import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ChevronDown, ChevronRight, Search, X, Server, Database, Layers } from 'lucide-react';

export type SettingsCategoryKey = 'vms' | 'databases' | 'redis';

export interface SelectableSettingsItem {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  searchText: string;
}

export interface SettingsCategoryGroup {
  key: SettingsCategoryKey;
  label: string;
  items: SelectableSettingsItem[];
}

interface SettingsItemPickerProps {
  groups: SettingsCategoryGroup[];
  selected: Record<SettingsCategoryKey, Set<string>>;
  accent?: 'blue' | 'emerald';
  isLoading?: boolean;
  emptyMessage?: string;
  onToggleItem: (category: SettingsCategoryKey, id: string) => void;
  onToggleCategory: (category: SettingsCategoryKey, ids: string[], selectAll: boolean) => void;
  onSelectAll: () => void;
  onClearAll: () => void;
}

interface CategoryCheckboxProps {
  checked: boolean;
  indeterminate: boolean;
  disabled?: boolean;
  accent: 'blue' | 'emerald';
  onChange: (checked: boolean) => void;
}

const CategoryCheckbox: React.FC<CategoryCheckboxProps> = ({
  checked,
  indeterminate,
  disabled,
  accent,
  onChange,
}) => {
  const ref = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const accentCls =
    accent === 'emerald'
      ? 'text-emerald-600 focus:ring-emerald-500'
      : 'text-blue-600 focus:ring-blue-500';

  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
      onClick={(e) => e.stopPropagation()}
      className={`rounded border-gray-300 dark:border-gray-600 ${accentCls} disabled:opacity-40 cursor-pointer`}
    />
  );
};

const CATEGORY_ICON: Record<SettingsCategoryKey, React.ReactNode> = {
  vms: <Server className="w-3.5 h-3.5 text-sky-500 flex-shrink-0" />,
  databases: <Database className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0" />,
  redis: <Layers className="w-3.5 h-3.5 text-rose-500 flex-shrink-0" />,
};

export const SettingsItemPicker: React.FC<SettingsItemPickerProps> = ({
  groups,
  selected,
  accent = 'blue',
  isLoading = false,
  emptyMessage = 'No items available.',
  onToggleItem,
  onToggleCategory,
  onSelectAll,
  onClearAll,
}) => {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<SettingsCategoryKey, boolean>>({
    vms: true,
    databases: true,
    redis: true,
  });

  const normalizedQuery = query.trim().toLowerCase();

  const totalCount = useMemo(
    () => groups.reduce((acc, g) => acc + g.items.length, 0),
    [groups]
  );

  const selectedCount = useMemo(
    () =>
      groups.reduce((acc, g) => {
        const set = selected[g.key];
        return acc + g.items.filter((item) => set.has(item.id)).length;
      }, 0),
    [groups, selected]
  );

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups;
    return groups.map((g) => ({
      ...g,
      items: g.items.filter((item) => item.searchText.includes(normalizedQuery)),
    }));
  }, [groups, normalizedQuery]);

  const checkboxCls =
    accent === 'emerald'
      ? 'text-emerald-600 focus:ring-emerald-500'
      : 'text-blue-600 focus:ring-blue-500';

  const focusRingCls =
    accent === 'emerald' ? 'focus:ring-emerald-500' : 'focus:ring-blue-500';

  if (isLoading) {
    return (
      <div className="rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40 p-4 text-center text-xs text-gray-500 dark:text-gray-400">
        Loading connections...
      </div>
    );
  }

  if (totalCount === 0) {
    return (
      <div className="rounded-md border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30 p-4 text-center text-xs text-gray-500 dark:text-gray-400">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/40 overflow-hidden">
      {/* Top Toolbar: Search + Select All / None */}
      <div className="px-2.5 py-2 border-b border-gray-200 dark:border-gray-700 bg-white/80 dark:bg-gray-800/80 flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, host, or tag..."
            className={`w-full pl-7 pr-6 py-1 text-xs rounded border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:outline-none focus:ring-1 ${focusRingCls}`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              title="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0 text-[11px]">
          <span className="font-mono text-gray-500 dark:text-gray-400">
            {selectedCount}/{totalCount}
          </span>
          <button
            type="button"
            onClick={onSelectAll}
            disabled={selectedCount === totalCount}
            className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40 transition-colors"
          >
            All
          </button>
          <button
            type="button"
            onClick={onClearAll}
            disabled={selectedCount === 0}
            className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40 transition-colors"
          >
            None
          </button>
        </div>
      </div>

      {/* Collapsible Category Lists */}
      <div className="max-h-60 overflow-y-auto divide-y divide-gray-200/80 dark:divide-gray-700/70">
        {filteredGroups.map((group) => {
          const fullGroup = groups.find((g) => g.key === group.key)!;
          const set = selected[group.key];
          const groupTotal = fullGroup.items.length;
          const visibleIds = group.items.map((it) => it.id);
          const groupSelectedCount = fullGroup.items.filter((it) => set.has(it.id)).length;
          const visibleSelectedCount = group.items.filter((it) => set.has(it.id)).length;
          const allChecked = visibleIds.length > 0 && visibleSelectedCount === visibleIds.length;
          const indeterminate = visibleSelectedCount > 0 && visibleSelectedCount < visibleIds.length;
          const isOpen = expanded[group.key];

          if (normalizedQuery && group.items.length === 0) {
            return null;
          }

          return (
            <div key={group.key}>
              {/* Category Header Row */}
              <div
                onClick={() =>
                  setExpanded((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                }
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-gray-100/70 dark:bg-gray-800/70 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer select-none transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <CategoryCheckbox
                    checked={allChecked}
                    indeterminate={indeterminate}
                    disabled={visibleIds.length === 0}
                    accent={accent}
                    onChange={(next) => onToggleCategory(group.key, visibleIds, next)}
                  />
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                  )}
                  {CATEGORY_ICON[group.key]}
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">
                    {group.label}
                  </span>
                </div>

                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 flex-shrink-0">
                  {groupSelectedCount}/{groupTotal}
                </span>
              </div>

              {/* Category Items */}
              {isOpen && (
                <div className="divide-y divide-gray-100 dark:divide-gray-800/80">
                  {group.items.length === 0 ? (
                    <p className="px-8 py-2 text-[11px] text-gray-400 dark:text-gray-500 italic">
                      No {group.label.toLowerCase()}
                    </p>
                  ) : (
                    group.items.map((item) => {
                      const isChecked = set.has(item.id);
                      return (
                        <label
                          key={item.id}
                          className={`flex items-center gap-2.5 pl-8 pr-2.5 py-1.5 cursor-pointer transition-colors ${
                            isChecked
                              ? 'bg-white dark:bg-gray-900/60'
                              : 'bg-gray-50/40 dark:bg-gray-900/20 opacity-70 hover:opacity-100'
                          } hover:bg-gray-100/70 dark:hover:bg-gray-800/50`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => onToggleItem(group.key, item.id)}
                            className={`rounded border-gray-300 dark:border-gray-600 ${checkboxCls} flex-shrink-0`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-xs font-medium text-gray-900 dark:text-gray-100 truncate">
                                {item.title}
                              </span>
                              {item.badge && (
                                <span className="text-[9px] font-mono uppercase font-semibold px-1.5 py-0.2 rounded bg-gray-200/80 dark:bg-gray-700 text-gray-600 dark:text-gray-300 flex-shrink-0">
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] font-mono text-gray-500 dark:text-gray-400 truncate">
                              {item.subtitle}
                            </p>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}

        {normalizedQuery && filteredGroups.every((g) => g.items.length === 0) && (
          <div className="p-4 text-center text-xs text-gray-500 dark:text-gray-400">
            No items match &ldquo;{query}&rdquo;.
          </div>
        )}
      </div>
    </div>
  );
};
