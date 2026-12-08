package ssh

import (
	"context"
	"fmt"
	"io"
	"net"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// Session represents an active interactive SSH terminal session
type Session struct {
	ID        string
	Client    *ssh.Client
	Session   *ssh.Session
	Stdin     io.WriteCloser
	Stdout    io.Reader
	Cols      int
	Rows      int
	createdAt time.Time
	sizeMu    sync.Mutex
	cancel    context.CancelFunc
	closeOnce sync.Once
}

// Manager coordinates all active SSH terminal connections
type Manager struct {
	mu           sync.RWMutex
	sessions     map[string]*Session
	outputSender func(sessionID string, chunk string)
	closeSender  func(sessionID string, reason string)
}

// NewManager creates a new SSH session manager
func NewManager(outputSender func(sessionID string, chunk string)) *Manager {
	return &Manager{
		sessions:     make(map[string]*Session),
		outputSender: outputSender,
	}
}

// SetCloseHandler registers a callback invoked when a session terminates unexpectedly (e.g. network drop)
func (m *Manager) SetCloseHandler(fn func(sessionID string, reason string)) {
	m.mu.Lock()
	m.closeSender = fn
	m.mu.Unlock()
}

// ConnectOptions contains connection parameters for establishing SSH
type ConnectOptions struct {
	SessionID string
	Host      string
	Port      int
	Username  string
	Password  string
	KeyData   string
	Cols      int
	Rows      int
}

// StartSession initiates an SSH connection, requests a PTY, and spawns the remote shell
func (m *Manager) StartSession(opts ConnectOptions) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if _, exists := m.sessions[opts.SessionID]; exists {
		return fmt.Errorf("session %s is already active", opts.SessionID)
	}

	var authMethods []ssh.AuthMethod
	if opts.Password != "" {
		authMethods = append(authMethods, ssh.Password(opts.Password))
	}
	if opts.KeyData != "" {
		signer, err := ssh.ParsePrivateKey([]byte(opts.KeyData))
		if err == nil {
			authMethods = append(authMethods, ssh.PublicKeys(signer))
		}
	}

	if len(authMethods) == 0 {
		return fmt.Errorf("no authentication method provided (password or private key required)")
	}

	config := &ssh.ClientConfig{
		User:            opts.Username,
		Auth:            authMethods,
		HostKeyCallback: ssh.InsecureIgnoreHostKey(), // Dev & internal workstation default
		Timeout:         10 * time.Second,
	}

	addr := net.JoinHostPort(opts.Host, fmt.Sprintf("%d", opts.Port))
	client, err := ssh.Dial("tcp", addr, config)
	if err != nil {
		return fmt.Errorf("failed to dial ssh host %s: %w", addr, err)
	}

	session, err := client.NewSession()
	if err != nil {
		client.Close()
		return fmt.Errorf("failed to create session: %w", err)
	}

	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}

	cols := opts.Cols
	if cols <= 0 {
		cols = 80
	}
	rows := opts.Rows
	if rows <= 0 {
		rows = 24
	}

	if err := session.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		session.Close()
		client.Close()
		return fmt.Errorf("failed to request pty: %w", err)
	}

	stdin, err := session.StdinPipe()
	if err != nil {
		session.Close()
		client.Close()
		return fmt.Errorf("failed to get stdin pipe: %w", err)
	}

	stdout, err := session.StdoutPipe()
	if err != nil {
		session.Close()
		client.Close()
		return fmt.Errorf("failed to get stdout pipe: %w", err)
	}

	if err := session.Shell(); err != nil {
		session.Close()
		client.Close()
		return fmt.Errorf("failed to spawn remote shell: %w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	sess := &Session{
		ID:        opts.SessionID,
		Client:    client,
		Session:   session,
		Stdin:     stdin,
		Stdout:    stdout,
		Cols:      cols,
		Rows:      rows,
		createdAt: time.Now(),
		cancel:    cancel,
	}

	m.sessions[opts.SessionID] = sess

	// Background workers: stdout streamer + SSH keepalive probe for fast network-drop detection
	go m.streamStdout(ctx, sess)
	go m.keepAlive(ctx, sess)

	return nil
}

// keepAlive sends periodic SSH keepalive requests so silently dropped Wi-Fi/VPN sockets are detected quickly
func (m *Manager) keepAlive(ctx context.Context, s *Session) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			done := make(chan error, 1)
			go func() {
				_, _, err := s.Client.SendRequest("keepalive@openssh.com", true, nil)
				done <- err
			}()

			select {
			case <-ctx.Done():
				return
			case err := <-done:
				if err != nil {
					m.handleUnexpectedClose(s.ID, fmt.Sprintf("connection lost: %v", err))
					return
				}
			case <-time.After(6 * time.Second):
				m.handleUnexpectedClose(s.ID, "connection timed out (no keepalive response)")
				return
			}
		}
	}
}

func (m *Manager) handleUnexpectedClose(sessionID string, reason string) {
	m.mu.Lock()
	sess, exists := m.sessions[sessionID]
	if exists {
		delete(m.sessions, sessionID)
	}
	cb := m.closeSender
	m.mu.Unlock()

	if !exists || sess == nil {
		return
	}

	sess.closeOnce.Do(func() {
		sess.cancel()
		if sess.Stdin != nil {
			_ = sess.Stdin.Close()
		}
		if sess.Session != nil {
			_ = sess.Session.Close()
		}
		if sess.Client != nil {
			_ = sess.Client.Close()
		}
	})

	if cb != nil {
		cb(sessionID, reason)
	}
}

// streamStdout reads from the SSH stdout pipe and pushes to the Wails event bus
func (m *Manager) streamStdout(ctx context.Context, s *Session) {
	// Brief delay so the frontend StartSSHSession promise resolves and registers
	// its Wails EventsOn listener before the first shell banner/prompt chunk emits.
	time.Sleep(50 * time.Millisecond)

	buf := make([]byte, 4096)
	for {
		select {
		case <-ctx.Done():
			return
		default:
			n, err := s.Stdout.Read(buf)
			if n > 0 && m.outputSender != nil {
				m.outputSender(s.ID, string(buf[:n]))
			}
			if err != nil {
				// If context wasn't manually cancelled, notify frontend so it can auto-reconnect
				if ctx.Err() == nil {
					reason := "session closed"
					if err != io.EOF {
						reason = err.Error()
					}
					m.handleUnexpectedClose(s.ID, reason)
				}
				return
			}
		}
	}
}

// WriteInput sends keystrokes or text from the frontend into the remote SSH stdin pipe
func (m *Manager) WriteInput(sessionID string, data string) error {
	m.mu.RLock()
	sess, exists := m.sessions[sessionID]
	m.mu.RUnlock()

	if !exists {
		return fmt.Errorf("session %s not found", sessionID)
	}

	_, err := sess.Stdin.Write([]byte(data))
	return err
}

// Resize updates the remote PTY dimensions when the frontend terminal window changes size
func (m *Manager) Resize(sessionID string, cols int, rows int) error {
	m.mu.RLock()
	sess, exists := m.sessions[sessionID]
	m.mu.RUnlock()

	if !exists {
		return fmt.Errorf("session %s not found", sessionID)
	}

	if cols <= 0 || rows <= 0 {
		return nil
	}

	sess.sizeMu.Lock()
	defer sess.sizeMu.Unlock()

	isInitialPhase := time.Since(sess.createdAt) < 4*time.Second
	if !isInitialPhase && sess.Cols == cols && sess.Rows == rows {
		return nil
	}

	sess.Cols = cols
	sess.Rows = rows

	// During the initial shell startup phase, bounce cols-1 -> cols so the remote
	// Linux kernel PTY (tty_do_resize) always sends SIGWINCH to bash/readline even
	// if RequestPty already set the same dimensions before bash finished .bashrc.
	if isInitialPhase && cols > 2 {
		_ = sess.Session.WindowChange(rows, cols-1)
	}

	return sess.Session.WindowChange(rows, cols)
}

// CloseSession terminates an active SSH session and frees its sockets
func (m *Manager) CloseSession(sessionID string) error {
	m.mu.Lock()
	sess, exists := m.sessions[sessionID]
	if exists {
		delete(m.sessions, sessionID)
	}
	m.mu.Unlock()

	if !exists {
		return nil
	}

	sess.closeOnce.Do(func() {
		sess.cancel()
		if sess.Stdin != nil {
			_ = sess.Stdin.Close()
		}
		if sess.Session != nil {
			_ = sess.Session.Close()
		}
		if sess.Client != nil {
			_ = sess.Client.Close()
		}
	})

	return nil
}

// CloseAll cleanly terminates all active sessions (called during application shutdown)
func (m *Manager) CloseAll() {
	m.mu.Lock()
	defer m.mu.Unlock()

	for id, sess := range m.sessions {
		sess.closeOnce.Do(func() {
			sess.cancel()
			if sess.Stdin != nil {
				_ = sess.Stdin.Close()
			}
			if sess.Session != nil {
				_ = sess.Session.Close()
			}
			if sess.Client != nil {
				_ = sess.Client.Close()
			}
		})
		delete(m.sessions, id)
	}
}
