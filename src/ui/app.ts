import { resolveDataUrl } from '../config';
import { extractFilterOptions, parseCompaniesCsv } from '../data/csv';
import type { FilterOptions } from '../data/types';
import { MAX_QUERY_LENGTH } from '../search/normalize';
import { createSearchIndex, searchCompanies } from '../search/search';
import type { SearchIndex, SearchResponse } from '../search/types';
import {
  ICON_PATHS,
  createEl,
  createLoadingSkeleton,
  createResultCard,
  createStateCard,
  createSvgIcon,
} from './render';
import { buildUrlSearch, readUrlState } from './urlState';

const PAGE_SIZE = 24;

interface ExampleChip {
  readonly label: string;
  readonly query: string;
  readonly hint: string;
}

const EXAMPLE_CHIPS: readonly ExampleChip[] = [
  { label: 'Manthan Logistics', query: 'Manthan Logistics', hint: 'Name' },
  {
    label: 'Lotusfield Healthcare Pvt Ltd',
    query: 'Lotusfield Healthcare Pvt Ltd',
    hint: 'Old name',
  },
  { label: 'Yashodep Agro', query: 'Yashodep Agro', hint: 'Misspelling' },
  {
    label: 'U16488TG1997PTC100685',
    query: 'U16488TG1997PTC100685',
    hint: 'Company number',
  },
];

function copyTextWithFallback(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => fallbackExecCopy(text),
    );
  }
  return Promise.resolve(fallbackExecCopy(text));
}

function fallbackExecCopy(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

export function mountApp(root: HTMLElement): void {
  root.replaceChildren();

  let index: SearchIndex | null = null;
  let filterOptions: FilterOptions = { states: [], statuses: [] };
  let loadError: string | null = null;
  let isLoading = true;

  const initialUrl = readUrlState(window.location.search);
  let query = initialUrl.query;
  let selectedState = initialUrl.state;
  let selectedStatus = initialUrl.status;
  let visibleCount = PAGE_SIZE;

  // Skip link for keyboard users
  const skipLink = createEl('a', 'skip-link', 'Skip to results');
  skipLink.href = '#results-region';

  // Header (compact on mobile so first result card sits above the fold)
  const header = createEl('header', 'site-header');
  const headerInner = createEl('div', 'container header-inner');
  const headerTop = createEl('div', 'header-top');
  const heading = createEl('h1', 'site-title', 'Company Search');
  const eyebrow = createEl('p', 'eyebrow', '600 synthetic');
  headerTop.append(heading, eyebrow);
  const subtitle = createEl(
    'p',
    'site-subtitle',
    'Search by name, former name or company number (CIN). All companies here are made up.',
  );
  headerInner.append(headerTop, subtitle);
  header.appendChild(headerInner);

  // Main container
  const main = createEl('main', 'page container');

  // Search panel
  const searchPanel = createEl('section', 'search-panel');
  searchPanel.setAttribute('aria-label', 'Search and filters');

  const searchForm = createEl('form', 'search-form');
  searchForm.setAttribute('role', 'search');
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    searchInput.blur();
  });

  const searchLabel = createEl(
    'label',
    'visually-hidden',
    'Search by company name, former name, or CIN',
  );
  searchLabel.htmlFor = 'search-input';

  const inputWrap = createEl('div', 'search-input-wrap');
  const searchIconWrap = createEl('span', 'search-icon');
  searchIconWrap.appendChild(createSvgIcon(ICON_PATHS.search, 20));

  const searchInput = createEl('input', 'search-input');
  searchInput.id = 'search-input';
  searchInput.type = 'search';
  searchInput.name = 'q';
  searchInput.value = query;
  searchInput.placeholder = 'Name, former name, or CIN…';
  searchInput.autocomplete = 'off';
  searchInput.spellcheck = false;
  searchInput.setAttribute('enterkeyhint', 'search');
  searchInput.setAttribute('aria-describedby', 'search-hint');

  const clearInputBtn = createEl('button', 'input-clear-btn');
  clearInputBtn.type = 'button';
  clearInputBtn.setAttribute('aria-label', 'Clear search text');
  clearInputBtn.appendChild(createSvgIcon(ICON_PATHS.clear, 18));
  clearInputBtn.hidden = query === '';

  inputWrap.append(searchIconWrap, searchInput, clearInputBtn);
  searchForm.append(searchLabel, inputWrap);

  // Example chips (single horizontally scrollable row on phones)
  const examplesRow = createEl('div', 'examples-row');
  examplesRow.id = 'search-hint';
  const chipList = createEl('div', 'chip-list');
  for (const example of EXAMPLE_CHIPS) {
    const chip = createEl('button', 'example-chip');
    chip.type = 'button';
    chip.setAttribute('aria-label', `${example.hint}: ${example.label}`);
    chip.append(
      createEl('span', 'chip-kind', example.hint),
      createEl('span', 'chip-sep', ': '),
      createEl('span', 'chip-query', example.label),
    );
    chip.addEventListener('click', () => {
      query = example.query;
      searchInput.value = example.query;
      visibleCount = PAGE_SIZE;
      syncUrl();
      render();
      searchInput.focus();
    });
    chipList.appendChild(chip);
  }
  examplesRow.appendChild(chipList);

  // Filters row (State + Status side by side on phones)
  const filtersRow = createEl('div', 'filters-row');

  const stateGroup = createEl('div', 'filter-group');
  const stateLabel = createEl('label', 'filter-label', 'State');
  stateLabel.htmlFor = 'filter-state';
  const stateSelect = createEl('select', 'filter-select');
  stateSelect.id = 'filter-state';
  stateSelect.appendChild(new Option('All states', ''));
  stateGroup.append(stateLabel, stateSelect);

  const statusGroup = createEl('div', 'filter-group');
  const statusLabel = createEl('label', 'filter-label', 'Status');
  statusLabel.htmlFor = 'filter-status';
  const statusSelect = createEl('select', 'filter-select');
  statusSelect.id = 'filter-status';
  statusSelect.appendChild(new Option('All statuses', ''));
  statusGroup.append(statusLabel, statusSelect);

  filtersRow.append(stateGroup, statusGroup);
  searchPanel.append(searchForm, examplesRow, filtersRow);

  // Notices area (truncation, near-miss summary)
  const noticesRegion = createEl('div', 'notices-region');

  // Results summary bar (small "Clear all" text button lives here to save vertical space)
  const resultsBar = createEl('div', 'results-bar');
  const countText = createEl('p', 'results-count');
  countText.setAttribute('role', 'status');
  countText.setAttribute('aria-live', 'polite');

  const resultsActions = createEl('div', 'results-actions');
  const hiddenFilterBtn = createEl('button', 'inline-link-btn', 'Clear filters');
  hiddenFilterBtn.type = 'button';
  hiddenFilterBtn.hidden = true;

  const clearAllBtn = createEl('button', 'inline-link-btn clear-all-link', 'Clear all');
  clearAllBtn.type = 'button';
  clearAllBtn.hidden = true;

  resultsActions.append(hiddenFilterBtn, clearAllBtn);
  resultsBar.append(countText, resultsActions);

  // Results list / state container
  const resultsRegion = createEl('section', 'results-region');
  resultsRegion.id = 'results-region';
  resultsRegion.setAttribute('aria-label', 'Search results');

  // Show more footer
  const paginationWrap = createEl('div', 'pagination-wrap');
  const showMoreBtn = createEl('button', 'btn btn--secondary show-more-btn');
  showMoreBtn.type = 'button';
  showMoreBtn.hidden = true;
  paginationWrap.appendChild(showMoreBtn);

  // Screen-reader announcement for clipboard copy
  const copyLive = createEl('span', 'visually-hidden');
  copyLive.setAttribute('role', 'status');
  copyLive.setAttribute('aria-live', 'polite');

  main.append(searchPanel, noticesRegion, resultsBar, resultsRegion, paginationWrap, copyLive);

  // Footer
  const footer = createEl('footer', 'site-footer');
  const footerInner = createEl('div', 'container footer-inner');
  footerInner.append(
    createEl(
      'p',
      'footer-note',
      'All 600 companies shown here are made up for a demonstration exercise. This page is not affiliated with FileSure or the Ministry of Corporate Affairs.',
    ),
    createEl(
      'p',
      'footer-keys',
      'Keyboard shortcuts: press / to focus search, Esc to clear search text.',
    ),
  );
  footer.appendChild(footerInner);

  root.append(skipLink, header, main, footer);

  function syncUrl(): void {
    const nextSearch = buildUrlSearch({
      query,
      state: selectedState,
      status: selectedStatus,
    });
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(null, '', nextUrl);
    }
  }

  function populateSelectOptions(options: FilterOptions): void {
    stateSelect.replaceChildren(new Option('All states', ''));
    for (const st of options.states) {
      stateSelect.appendChild(new Option(st, st));
    }
    statusSelect.replaceChildren(new Option('All statuses', ''));
    for (const status of options.statuses) {
      statusSelect.appendChild(new Option(status, status));
    }

    // Safely ignore unknown URL filter values
    if (selectedState && !options.states.includes(selectedState)) {
      selectedState = '';
    }
    if (selectedStatus && !options.statuses.includes(selectedStatus)) {
      selectedStatus = '';
    }
    stateSelect.value = selectedState;
    statusSelect.value = selectedStatus;
  }

  function clearFiltersOnly(): void {
    selectedState = '';
    selectedStatus = '';
    stateSelect.value = '';
    statusSelect.value = '';
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
  }

  function clearAll(): void {
    query = '';
    searchInput.value = '';
    selectedState = '';
    selectedStatus = '';
    stateSelect.value = '';
    statusSelect.value = '';
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
    searchInput.focus();
  }

  let copyResetTimer = new WeakMap<HTMLButtonElement, number>();

  function handleCopyCin(cin: string, button: HTMLButtonElement): void {
    void copyTextWithFallback(cin).then((ok) => {
      const prevTimer = copyResetTimer.get(button);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);

      button.replaceChildren(
        createSvgIcon(ok ? ICON_PATHS.check : ICON_PATHS.alert, 14),
        createEl('span', 'copy-btn-label', ok ? 'Copied' : 'Failed'),
      );
      button.classList.toggle('copy-btn--copied', ok);
      copyLive.textContent = ok
        ? `Copied CIN ${cin} to clipboard.`
        : `Could not copy CIN ${cin}.`;

      const timer = window.setTimeout(() => {
        button.replaceChildren(
          createSvgIcon(ICON_PATHS.copy, 14),
          createEl('span', 'copy-btn-label', 'Copy'),
        );
        button.classList.remove('copy-btn--copied');
      }, 1800);
      copyResetTimer.set(button, timer);
    });
  }

  function makeExampleActions(): Array<{ label: string; onClick: () => void }> {
    return EXAMPLE_CHIPS.slice(0, 3).map((ex) => ({
      label: ex.label,
      onClick: () => {
        query = ex.query;
        searchInput.value = ex.query;
        visibleCount = PAGE_SIZE;
        syncUrl();
        render();
        searchInput.focus();
      },
    }));
  }

  function renderNoticeBanner(text: string, tone: 'info' | 'warning'): HTMLElement {
    const banner = createEl('div', `notice-banner notice-banner--${tone}`);
    banner.setAttribute('role', tone === 'warning' ? 'note' : 'status');
    banner.appendChild(createEl('span', undefined, text));
    return banner;
  }

  function renderCountSummary(response: SearchResponse): string {
    const total = response.results.length;
    const shown = Math.min(visibleCount, total);

    if (response.mode === 'browse') {
      if (total === 0) return 'No companies match the active filters.';
      return total > shown
        ? `Showing ${shown} of ${total} companies`
        : `${total} ${total === 1 ? 'company' : 'companies'}`;
    }

    if (total === 0) return '0 matches';

    const base =
      response.mode === 'cin-near'
        ? `${total} closest CIN ${total === 1 ? 'match' : 'matches'} (not exact)`
        : total > shown
          ? `Showing ${shown} of ${total} matches`
          : `${total} ${total === 1 ? 'match' : 'matches'}`;

    if (response.hiddenByFilters > 0) {
      return `${base} · ${response.hiddenByFilters} hidden by filters`;
    }
    return base;
  }

  function render(): void {
    const hasAnyFilter = query.trim() !== '' || selectedState !== '' || selectedStatus !== '';
    clearInputBtn.hidden = query === '';
    clearAllBtn.hidden = !hasAnyFilter;
    noticesRegion.replaceChildren();
    hiddenFilterBtn.hidden = true;
    showMoreBtn.hidden = true;

    if (isLoading) {
      countText.textContent = 'Loading companies…';
      stateSelect.disabled = true;
      statusSelect.disabled = true;
      resultsRegion.replaceChildren(createLoadingSkeleton(4));
      return;
    }

    if (loadError || !index) {
      countText.textContent = 'Dataset unavailable';
      stateSelect.disabled = true;
      statusSelect.disabled = true;
      resultsRegion.replaceChildren(
        createStateCard({
          tone: 'error',
          title: 'Could not load company data',
          body: loadError ?? 'An unexpected error occurred while reading companies.csv.',
          actions: [
            {
              label: 'Retry',
              variant: 'primary',
              onClick: () => {
                void loadDataset();
              },
            },
          ],
        }),
      );
      return;
    }

    stateSelect.disabled = false;
    statusSelect.disabled = false;

    const response = searchCompanies(index, query, {
      state: selectedState || undefined,
      status: selectedStatus || undefined,
    });

    if (response.truncated) {
      noticesRegion.appendChild(
        renderNoticeBanner(
          `Your query was trimmed to the first ${MAX_QUERY_LENGTH} characters so search stays fast.`,
          'info',
        ),
      );
    }

    if (response.mode === 'cin-near' && response.message) {
      const capDetail = response.nearMatchesTruncated
        ? ` Showing the first ${response.results.length} of ${response.totalNearMatches} closest candidates.`
        : '';
      noticesRegion.appendChild(
        renderNoticeBanner(`${response.message}${capDetail}`, 'warning'),
      );
    }

    countText.textContent = renderCountSummary(response);
    if (response.hiddenByFilters > 0 && response.results.length > 0) {
      hiddenFilterBtn.hidden = false;
    }

    // Empty / special states
    if (response.results.length === 0) {
      if (response.mode === 'empty-punctuation') {
        resultsRegion.replaceChildren(
          createStateCard({
            tone: 'neutral',
            title: 'No searchable letters or digits',
            body: response.message ?? 'Enter letters or numbers to search.',
            bullets: response.suggestions,
            actions: makeExampleActions(),
          }),
        );
        return;
      }

      if (response.mode === 'generic-only') {
        resultsRegion.replaceChildren(
          createStateCard({
            tone: 'neutral',
            title: 'Add a company name or CIN',
            body:
              response.message ??
              'Those words appear in almost every company name and are too broad on their own.',
            bullets: response.suggestions,
            actions: makeExampleActions(),
          }),
        );
        return;
      }

      if (response.hiddenByFilters > 0) {
        const activeFilterParts: string[] = [];
        if (selectedState) activeFilterParts.push(`State: ${selectedState}`);
        if (selectedStatus) activeFilterParts.push(`Status: ${selectedStatus}`);
        resultsRegion.replaceChildren(
          createStateCard({
            tone: 'warning',
            title: `${response.hiddenByFilters} ${response.hiddenByFilters === 1 ? 'match is' : 'matches are'} hidden by your filters`,
            body: `Active filter${activeFilterParts.length === 1 ? '' : 's'}: ${activeFilterParts.join(', ')}.`,
            actions: [
              {
                label: 'Clear filters',
                variant: 'primary',
                onClick: clearFiltersOnly,
              },
              {
                label: 'Clear all',
                variant: 'secondary',
                onClick: clearAll,
              },
            ],
          }),
        );
        return;
      }

      if (response.mode === 'cin-miss') {
        resultsRegion.replaceChildren(
          createStateCard({
            tone: 'neutral',
            title: 'No matching CIN found',
            body: response.message ?? 'No exact or close CIN matched your entry.',
            bullets: response.suggestions,
            actions: makeExampleActions(),
          }),
        );
        return;
      }

      resultsRegion.replaceChildren(
        createStateCard({
          tone: 'neutral',
          title: 'No matching companies',
          body: response.message ?? 'Try adjusting your search or filters.',
          bullets: response.suggestions,
          actions: hasAnyFilter
            ? [
                {
                  label: 'Clear search & filters',
                  variant: 'primary',
                  onClick: clearAll,
                },
                ...makeExampleActions().slice(0, 2),
              ]
            : makeExampleActions(),
        }),
      );
      return;
    }

    // Render result cards (paginated)
    const list = createEl('div', 'results-list');
    const slice = response.results.slice(0, visibleCount);
    for (const item of slice) {
      list.appendChild(createResultCard(item, handleCopyCin));
    }
    resultsRegion.replaceChildren(list);

    const remaining = response.results.length - slice.length;
    if (remaining > 0) {
      const nextBatch = Math.min(PAGE_SIZE, remaining);
      showMoreBtn.textContent = `Show ${nextBatch} more (${remaining} remaining)`;
      showMoreBtn.hidden = false;
    }
  }

  async function loadDataset(): Promise<void> {
    isLoading = true;
    loadError = null;
    render();

    try {
      const url = resolveDataUrl(import.meta.env.BASE_URL, 'companies.csv');
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} while fetching company records.`);
      }
      const csvText = await res.text();
      const companies = parseCompaniesCsv(csvText);
      filterOptions = extractFilterOptions(companies);
      index = createSearchIndex(companies);
      populateSelectOptions(filterOptions);
      isLoading = false;
      syncUrl();
      render();
    } catch (err) {
      isLoading = false;
      loadError =
        err instanceof Error
          ? err.message
          : 'Unable to read the company dataset. Check your connection and try again.';
      render();
    }
  }

  // Event listeners
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
  });

  clearInputBtn.addEventListener('click', () => {
    query = '';
    searchInput.value = '';
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
    searchInput.focus();
  });

  stateSelect.addEventListener('change', () => {
    selectedState = stateSelect.value;
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
  });

  statusSelect.addEventListener('change', () => {
    selectedStatus = statusSelect.value;
    visibleCount = PAGE_SIZE;
    syncUrl();
    render();
  });

  clearAllBtn.addEventListener('click', clearAll);
  hiddenFilterBtn.addEventListener('click', clearFiltersOnly);

  showMoreBtn.addEventListener('click', () => {
    visibleCount += PAGE_SIZE;
    render();
  });

  // Keyboard shortcuts: `/` focuses search, `Escape` clears inside search input
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (!isTyping) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
    }
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && query !== '') {
      e.preventDefault();
      query = '';
      searchInput.value = '';
      visibleCount = PAGE_SIZE;
      syncUrl();
      render();
    }
  });

  window.addEventListener('popstate', () => {
    const next = readUrlState(window.location.search);
    query = next.query;
    selectedState = filterOptions.states.includes(next.state) ? next.state : '';
    selectedStatus = filterOptions.statuses.includes(next.status) ? next.status : '';
    searchInput.value = query;
    stateSelect.value = selectedState;
    statusSelect.value = selectedStatus;
    visibleCount = PAGE_SIZE;
    render();
  });

  void loadDataset();
}
