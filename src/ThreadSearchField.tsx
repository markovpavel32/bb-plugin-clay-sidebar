import { useRef, type KeyboardEvent } from "react";
import { Icon } from "./components/Icon";

/**
 * Thread search above the project scope control. It filters the sidebar in
 * place; the only key it takes is Escape while the field holds a query, so no
 * host shortcut is intercepted and no global key listener is installed.
 */
export function ThreadSearchField({
  query = "",
  onQueryChange = () => {},
}: {
  query?: string;
  onQueryChange?: (query: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const clear = () => {
    onQueryChange?.("");
    inputRef.current?.focus();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.key !== "Escape" || query.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    onQueryChange?.("");
  };
  return (
    <div className="bb-clay-search" data-clay-search="">
      <Icon name="Search" className="bb-clay-search-icon" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        className="bb-clay-search-input"
        aria-label="Поиск тредов"
        placeholder="Поиск тредов"
        value={query}
        onChange={(event) => onQueryChange?.(event.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
      />
      {query.length > 0 ? (
        <button
          type="button"
          className="bb-clay-search-clear"
          aria-label="Очистить поиск"
          title="Очистить поиск"
          onClick={clear}
        >
          <Icon name="CircleX" className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}
