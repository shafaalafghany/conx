import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { CornerDownLeft, X } from 'lucide-react';

export interface FilterColumnOption {
  name: string;
  type?: string;
  primaryKey?: boolean;
}

interface FilterToolbarProps {
  hasActiveResult: boolean;
  isLoading: boolean;
  whereInput: string;
  orderByInput: string;
  columns?: FilterColumnOption[];
  onRefresh: () => void;
  onWhereChange: (val: string) => void;
  onOrderByChange: (val: string) => void;
  onClearFilters: () => void;
  onApplyFilter: () => void;
}

interface SuggestionItem {
  value: string;
  insertText: string;
  kind: 'column' | 'keyword';
  detail?: string;
  primaryKey?: boolean;
}

const WHERE_OPERATORS: SuggestionItem[] = [
  { value: '=', insertText: '= ', kind: 'keyword', detail: 'equals' },
  { value: '!=', insertText: '!= ', kind: 'keyword', detail: 'not equals' },
  { value: 'LIKE', insertText: "LIKE '%%'", kind: 'keyword', detail: 'pattern match' },
  { value: 'IN (...)', insertText: 'IN ()', kind: 'keyword', detail: 'list match' },
  { value: 'IS NULL', insertText: 'IS NULL', kind: 'keyword', detail: 'null check' },
  { value: 'IS NOT NULL', insertText: 'IS NOT NULL', kind: 'keyword', detail: 'non-null check' },
  { value: '>', insertText: '> ', kind: 'keyword', detail: 'greater than' },
  { value: '<', insertText: '< ', kind: 'keyword', detail: 'less than' },
  { value: 'BETWEEN', insertText: 'BETWEEN ', kind: 'keyword', detail: 'range' },
];

const WHERE_LOGIC: SuggestionItem[] = [
  { value: 'AND', insertText: 'AND ', kind: 'keyword', detail: 'combine condition' },
  { value: 'OR', insertText: 'OR ', kind: 'keyword', detail: 'alternative condition' },
];

const ORDER_DIRECTIONS: SuggestionItem[] = [
  { value: 'DESC', insertText: 'DESC', kind: 'keyword', detail: 'descending' },
  { value: 'ASC', insertText: 'ASC', kind: 'keyword', detail: 'ascending' },
];

function isInsideQuotes(text: string): boolean {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
  }
  return inSingle || inDouble;
}

function getTokenAtCursor(value: string, cursor: number) {
  const before = value.slice(0, cursor);
  const match = before.match(/([A-Za-z0-9_$.`]*)$/);
  const rawToken = match ? match[1] : '';
  const start = cursor - rawToken.length;
  const cleanToken = rawToken.replace(/^`/, '');
  const prefixBeforeToken = before.slice(0, start).trimEnd();
  return { rawToken, cleanToken, start, before, prefixBeforeToken };
}

function rankColumns(columns: FilterColumnOption[], query: string): SuggestionItem[] {
  const q = query.toLowerCase();
  const prefixMatches: FilterColumnOption[] = [];
  const wordBoundaryMatches: FilterColumnOption[] = [];
  const containsMatches: FilterColumnOption[] = [];

  for (const col of columns) {
    const lower = col.name.toLowerCase();
    if (!q || lower.startsWith(q)) {
      prefixMatches.push(col);
    } else if (lower.includes(`_${q}`) || lower.includes(`.${q}`)) {
      wordBoundaryMatches.push(col);
    } else if (lower.includes(q)) {
      containsMatches.push(col);
    }
  }

  return [...prefixMatches, ...wordBoundaryMatches, ...containsMatches].map((col) => ({
    value: col.name,
    insertText: col.name,
    kind: 'column',
    detail: col.type,
    primaryKey: col.primaryKey,
  }));
}

function getWhereSuggestions(
  value: string,
  cursor: number,
  columns: FilterColumnOption[]
): SuggestionItem[] {
  const { cleanToken, before, prefixBeforeToken } = getTokenAtCursor(value, cursor);
  if (isInsideQuotes(before)) return [];

  const columnSet = new Set(columns.map((c) => c.name.toLowerCase()));
  const lastWordMatch = prefixBeforeToken.match(/([A-Za-z0-9_$.`]+)$/);
  const prevWord = lastWordMatch ? lastWordMatch[1].replace(/`/g, '').toLowerCase() : '';
  const q = cleanToken.toLowerCase();

  // Right after a known column name (e.g. "status ") -> suggest operators + columns if typing
  if (prevWord && columnSet.has(prevWord) && !/[=(,]$/.test(prefixBeforeToken)) {
    const ops = WHERE_OPERATORS.filter((op) => !q || op.value.toLowerCase().startsWith(q));
    if (ops.length > 0) return ops;
  }

  // Right after a completed comparison value (e.g. "status = 'active' " or "id > 10 ") -> suggest AND / OR first
  const endsWithValue =
    prefixBeforeToken.length > 0 &&
    !/(?:^|\s)(?:AND|OR|NOT|WHERE|BETWEEN|LIKE|IN)$/i.test(prefixBeforeToken) &&
    !/[=(<>!,+-/*]$/.test(prefixBeforeToken) &&
    !columnSet.has(prevWord);

  if (endsWithValue) {
    const logic = WHERE_LOGIC.filter((kw) => !q || kw.value.toLowerCase().startsWith(q));
    const cols = q ? rankColumns(columns, q) : [];
    return [...logic, ...cols];
  }

  // Default: suggest columns matching current token
  return rankColumns(columns, q);
}

function getOrderBySuggestions(
  value: string,
  cursor: number,
  columns: FilterColumnOption[]
): SuggestionItem[] {
  const { cleanToken, before, prefixBeforeToken } = getTokenAtCursor(value, cursor);
  if (isInsideQuotes(before)) return [];

  const columnSet = new Set(columns.map((c) => c.name.toLowerCase()));
  const lastWordMatch = prefixBeforeToken.match(/([A-Za-z0-9_$.`]+)$/);
  const prevWord = lastWordMatch ? lastWordMatch[1].replace(/`/g, '').toLowerCase() : '';
  const q = cleanToken.toLowerCase();

  // Right after a column name (e.g. "created_at " or "created_at d") -> suggest DESC / ASC
  if (
    prevWord &&
    columnSet.has(prevWord) &&
    !prefixBeforeToken.endsWith(',')
  ) {
    const dirs = ORDER_DIRECTIONS.filter((d) => !q || d.value.toLowerCase().startsWith(q));
    if (dirs.length > 0) return dirs;
  }

  // After ASC/DESC without comma, don't clutter with suggestions unless user types comma
  if ((prevWord === 'asc' || prevWord === 'desc') && !prefixBeforeToken.endsWith(',')) {
    return [];
  }

  return rankColumns(columns, q);
}

interface AutocompleteSQLInputProps {
  mode: 'where' | 'orderBy';
  value: string;
  disabled: boolean;
  placeholder: string;
  badgeText: string;
  badgeColorClass: string;
  focusRingClass: string;
  inputPaddingLeftClass: string;
  testId: string;
  columns: FilterColumnOption[];
  onChange: (val: string) => void;
  onApplyFilter: () => void;
}

const AutocompleteSQLInput: React.FC<AutocompleteSQLInputProps> = ({
  mode,
  value,
  disabled,
  placeholder,
  badgeText,
  badgeColorClass,
  focusRingClass,
  inputPaddingLeftClass,
  testId,
  columns,
  onChange,
  onApplyFilter,
}) => {
  const [open, setOpen] = useState(false);
  const [cursorPos, setCursorPos] = useState(value.length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [userNavigated, setUserNavigated] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const suggestions = useMemo(() => {
    if (disabled || columns.length === 0) return [];
    return mode === 'where'
      ? getWhereSuggestions(value, cursorPos, columns)
      : getOrderBySuggestions(value, cursorPos, columns);
  }, [disabled, columns, mode, value, cursorPos]);

  useEffect(() => {
    setActiveIndex(0);
    setUserNavigated(false);
  }, [value, cursorPos]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-suggestion-idx="${activeIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const applySuggestion = useCallback(
    (item: SuggestionItem) => {
      const pos = inputRef.current?.selectionStart ?? cursorPos;
      const { start } = getTokenAtCursor(value, pos);
      const after = value.slice(pos);
      let insert = item.insertText;

      // Add a trailing space after inserting a column so user can keep typing operator / ASC / DESC
      const needsTrailingSpace =
        item.kind === 'column' && !after.startsWith(' ') && !after.startsWith(',');
      if (needsTrailingSpace) {
        insert = `${insert} `;
      }

      const nextValue = `${value.slice(0, start)}${insert}${after}`;
      let nextCursor = start + insert.length;

      // Place cursor inside quotes/parens for LIKE '%%' or IN ()
      if (item.insertText === "LIKE '%%'") {
        nextCursor = start + "LIKE '%".length;
      } else if (item.insertText === 'IN ()') {
        nextCursor = start + 'IN ('.length;
      }

      onChange(nextValue);
      setCursorPos(nextCursor);
      setUserNavigated(false);

      // Keep dropdown open right after inserting a column in ORDER BY so DESC/ASC shows immediately,
      // otherwise close after keyword/operator completion
      const keepOpen = item.kind === 'column';
      setOpen(keepOpen);

      requestAnimationFrame(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.setSelectionRange(nextCursor, nextCursor);
        }
      });
    },
    [cursorPos, onChange, value]
  );

  const showDropdown = open && !disabled && suggestions.length > 0;

  return (
    <div ref={containerRef} className="relative flex items-center w-full">
      <span
        className={`absolute left-2 text-[10px] font-bold font-mono uppercase tracking-wider px-1.5 py-0.5 rounded pointer-events-none select-none transition-colors z-10 ${badgeColorClass}`}
      >
        {badgeText}
      </span>

      <input
        ref={inputRef}
        type="text"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        data-testid={testId}
        autoComplete="off"
        spellCheck={false}
        onFocus={(e) => {
          setCursorPos(e.currentTarget.selectionStart ?? value.length);
          if (columns.length > 0) setOpen(true);
        }}
        onClick={(e) => {
          setCursorPos(e.currentTarget.selectionStart ?? value.length);
          if (columns.length > 0) setOpen(true);
        }}
        onChange={(e) => {
          const nextVal = e.target.value;
          const nextPos = e.target.selectionStart ?? nextVal.length;
          onChange(nextVal);
          setCursorPos(nextPos);
          if (columns.length > 0) setOpen(true);
        }}
        onKeyUp={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
            setCursorPos(e.currentTarget.selectionStart ?? value.length);
          }
        }}
        onKeyDown={(e) => {
          if (e.ctrlKey && e.code === 'Space') {
            e.preventDefault();
            setCursorPos(e.currentTarget.selectionStart ?? value.length);
            setOpen(true);
            return;
          }

          if (showDropdown) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setUserNavigated(true);
              setActiveIndex((prev) => (prev + 1) % suggestions.length);
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setUserNavigated(true);
              setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
              return;
            }
            if (e.key === 'Tab') {
              e.preventDefault();
              const chosen = suggestions[activeIndex];
              if (chosen) applySuggestion(chosen);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              return;
            }
            if (e.key === 'Enter') {
              const pos = e.currentTarget.selectionStart ?? value.length;
              const { cleanToken } = getTokenAtCursor(value, pos);
              const chosen = suggestions[activeIndex];
              // If user explicitly navigated with arrows or is mid-typing a partial column/keyword, accept it;
              // otherwise submit the filter directly so Enter feels instant.
              const isPartialMatch =
                cleanToken.length > 0 &&
                chosen &&
                chosen.value.toLowerCase() !== cleanToken.toLowerCase();
              if (chosen && (userNavigated || isPartialMatch)) {
                e.preventDefault();
                applySuggestion(chosen);
                return;
              }
            }
          }

          if (e.key === 'Enter') {
            e.preventDefault();
            setOpen(false);
            onApplyFilter();
          }
        }}
        className={`w-full ${inputPaddingLeftClass} pr-7 py-1.5 text-xs font-mono rounded-md border transition-colors focus:outline-none ${
          !disabled
            ? `bg-gray-50 dark:bg-gray-900 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 ${focusRingClass}`
            : 'bg-gray-100/50 dark:bg-gray-900/30 border-gray-200 dark:border-gray-700 text-gray-400 dark:text-gray-500 placeholder-gray-400/60 cursor-not-allowed opacity-60'
        }`}
      />

      {!disabled && value && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange('');
            setCursorPos(0);
            inputRef.current?.focus();
          }}
          title={`Clear ${badgeText}`}
          aria-label={`Clear ${badgeText}`}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-200/70 dark:hover:bg-gray-700/70 transition-colors"
        >
          <X className="w-3 h-3" />
        </button>
      )}

      {showDropdown && (
        <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg overflow-hidden">
          <div ref={listRef} className="max-h-52 overflow-y-auto py-1">
            {suggestions.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={`${item.kind}-${item.value}`}
                  type="button"
                  data-suggestion-idx={idx}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(item);
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between gap-2 transition-colors ${
                    isActive
                      ? 'bg-blue-50 dark:bg-blue-900/40 text-blue-900 dark:text-blue-100'
                      : 'text-gray-800 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[9px] font-bold uppercase px-1 py-0.2 rounded flex-shrink-0 ${
                        item.kind === 'column'
                          ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-300'
                          : 'bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300'
                      }`}
                    >
                      {item.kind === 'column' ? 'col' : 'sql'}
                    </span>
                    <span className="font-mono truncate">{item.value}</span>
                    {item.primaryKey && (
                      <span className="text-[9px] font-mono font-semibold px-1 rounded bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300 flex-shrink-0">
                        PK
                      </span>
                    )}
                  </div>
                  {item.detail && (
                    <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500 truncate max-w-[110px] flex-shrink-0">
                      {item.detail}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="px-2.5 py-1 border-t border-gray-100 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-950/50 text-[10px] text-gray-400 dark:text-gray-500 flex items-center justify-between">
            <span>↑↓ navigate · Tab / Click insert</span>
            <span>Enter to filter</span>
          </div>
        </div>
      )}
    </div>
  );
};

export const FilterToolbar: React.FC<FilterToolbarProps> = ({
  hasActiveResult,
  isLoading,
  whereInput,
  orderByInput,
  columns = [],
  onRefresh,
  onWhereChange,
  onOrderByChange,
  onClearFilters,
  onApplyFilter,
}) => {
  return (
    <div
      data-testid="db-filter-toolbar"
      className={`flex items-center gap-2 mb-2 p-2 rounded-lg border transition-all ${
        hasActiveResult
          ? 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 shadow-xs'
          : 'bg-gray-50/80 dark:bg-gray-800/40 border-gray-200/60 dark:border-gray-700/60'
      }`}
    >
      {/* Refresh Button */}
      <button
        type="button"
        onClick={onRefresh}
        disabled={!hasActiveResult || isLoading}
        title={hasActiveResult ? 'Refresh active table query' : 'Open a result tab to refresh'}
        data-testid="filter-toolbar-refresh-btn"
        className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-all flex-shrink-0 ${
          hasActiveResult && !isLoading
            ? 'text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 active:scale-95'
            : 'text-gray-400 dark:text-gray-500 bg-gray-100/50 dark:bg-gray-700/50 cursor-not-allowed opacity-60'
        }`}
      >
        <svg
          className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-blue-500' : ''}`}
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
          />
        </svg>
        <span>Refresh</span>
      </button>

      <div className="h-4 w-px bg-gray-200 dark:bg-gray-700 flex-shrink-0" />

      {/* WHERE Clause Input with Column Autocomplete */}
      <div className="flex-1 min-w-0">
        <AutocompleteSQLInput
          mode="where"
          value={whereInput}
          disabled={!hasActiveResult}
          placeholder={
            hasActiveResult
              ? "condition (e.g. status = 'active' AND id > 100)..."
              : 'Open a result tab to filter with WHERE clause...'
          }
          badgeText="WHERE"
          badgeColorClass={
            hasActiveResult
              ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/40'
              : 'text-gray-400 dark:text-gray-500 bg-gray-200/50 dark:bg-gray-700/50'
          }
          focusRingClass="focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
          inputPaddingLeftClass="pl-[66px]"
          testId="filter-toolbar-where-input"
          columns={columns}
          onChange={onWhereChange}
          onApplyFilter={onApplyFilter}
        />
      </div>

      {/* ORDER BY Clause Input with Column & Direction Autocomplete */}
      <div className="w-56 sm:w-64 md:w-72 flex-shrink-0 min-w-0">
        <AutocompleteSQLInput
          mode="orderBy"
          value={orderByInput}
          disabled={!hasActiveResult}
          placeholder={hasActiveResult ? 'e.g. created_at DESC' : 'ORDER BY...'}
          badgeText="ORDER BY"
          badgeColorClass={
            hasActiveResult
              ? 'text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-900/40'
              : 'text-gray-400 dark:text-gray-500 bg-gray-200/50 dark:bg-gray-700/50'
          }
          focusRingClass="focus:ring-1 focus:ring-purple-500 focus:border-purple-500"
          inputPaddingLeftClass="pl-[84px]"
          testId="filter-toolbar-order-input"
          columns={columns}
          onChange={onOrderByChange}
          onApplyFilter={onApplyFilter}
        />
      </div>

      {/* Dedicated Clear Filters Button (always mounted to prevent layout shift when typing) */}
      <button
        type="button"
        onClick={onClearFilters}
        disabled={!hasActiveResult || (!whereInput && !orderByInput) || isLoading}
        title="Clear WHERE and ORDER BY clauses"
        data-testid="filter-toolbar-clear-btn"
        className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-all flex-shrink-0 ${
          hasActiveResult && (whereInput || orderByInput) && !isLoading
            ? 'text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-700 border-gray-300 dark:border-gray-600 hover:bg-gray-200 dark:hover:bg-gray-600 active:scale-95'
            : 'text-gray-400 dark:text-gray-500 bg-gray-100/50 dark:bg-gray-700/40 border-gray-200/80 dark:border-gray-700 cursor-not-allowed opacity-55'
        }`}
      >
        <X className="w-3.5 h-3.5" />
        <span>Clear</span>
      </button>

      {/* Apply Filter Button (Enter icon) */}
      <button
        type="button"
        onClick={onApplyFilter}
        disabled={!hasActiveResult || isLoading}
        title={hasActiveResult ? 'Apply WHERE and ORDER BY filter (Enter)' : 'Open a result tab to filter'}
        data-testid="filter-toolbar-apply-btn"
        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md shadow-xs transition-all flex-shrink-0 ${
          hasActiveResult && !isLoading
            ? 'text-white bg-blue-600 hover:bg-blue-700 active:scale-95'
            : 'text-gray-400 dark:text-gray-500 bg-gray-200 dark:bg-gray-700 cursor-not-allowed opacity-60'
        }`}
      >
        <CornerDownLeft className="w-3.5 h-3.5" />
        <span>Filter</span>
      </button>
    </div>
  );
};
