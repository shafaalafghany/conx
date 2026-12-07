//go:build windows

package main

import (
	"os"
	"syscall"
	"unsafe"
)

var (
	modKernel32               = syscall.NewLazyDLL("kernel32.dll")
	modUser32                 = syscall.NewLazyDLL("user32.dll")
	procGetModuleHandleW      = modKernel32.NewProc("GetModuleHandleW")
	procEnumWindows           = modUser32.NewProc("EnumWindows")
	procGetWindowThreadProcID = modUser32.NewProc("GetWindowThreadProcessId")
	procGetClassNameW         = modUser32.NewProc("GetClassNameW")
	procGetSystemMetrics      = modUser32.NewProc("GetSystemMetrics")
	procLoadImageW            = modUser32.NewProc("LoadImageW")
	procSendMessageW          = modUser32.NewProc("SendMessageW")
)

const (
	wailsAppIconID  = 3
	winImageIcon    = 1
	winWMSetIcon    = 0x0080
	winIconSmall    = 0
	winIconBig      = 1
	winSMCxIcon     = 11
	winSMCyIcon     = 12
	winSMCxSmIcon   = 49
	winSMCySmIcon   = 50
)

// applyWindowIcon explicitly assigns both ICON_BIG (taskbar/Alt-Tab) and ICON_SMALL (titlebar)
// from the embedded Windows icon resource (ID=3) because Wails v2.9 only sets ICON_SMALL.
func (a *App) applyWindowIcon() {
	hInst, _, _ := procGetModuleHandleW.Call(0)
	if hInst == 0 {
		return
	}

	cxBig, _, _ := procGetSystemMetrics.Call(winSMCxIcon)
	cyBig, _, _ := procGetSystemMetrics.Call(winSMCyIcon)
	cxSm, _, _ := procGetSystemMetrics.Call(winSMCxSmIcon)
	cySm, _, _ := procGetSystemMetrics.Call(winSMCySmIcon)

	hIconBig, _, _ := procLoadImageW.Call(hInst, wailsAppIconID, winImageIcon, cxBig, cyBig, 0)
	hIconSmall, _, _ := procLoadImageW.Call(hInst, wailsAppIconID, winImageIcon, cxSm, cySm, 0)
	if hIconBig == 0 && hIconSmall == 0 {
		return
	}

	currentPID := uint32(os.Getpid())
	cb := syscall.NewCallback(func(hwnd uintptr, lparam uintptr) uintptr {
		var pid uint32
		procGetWindowThreadProcID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
		if pid != currentPID {
			return 1
		}

		var classBuf [64]uint16
		n, _, _ := procGetClassNameW.Call(hwnd, uintptr(unsafe.Pointer(&classBuf[0])), uintptr(len(classBuf)))
		if n > 0 && syscall.UTF16ToString(classBuf[:n]) == "wailsWindow" {
			if hIconBig != 0 {
				procSendMessageW.Call(hwnd, winWMSetIcon, winIconBig, hIconBig)
			}
			if hIconSmall != 0 {
				procSendMessageW.Call(hwnd, winWMSetIcon, winIconSmall, hIconSmall)
			}
			return 0
		}
		return 1
	})

	procEnumWindows.Call(cb, 0)
}
