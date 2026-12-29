import { formatPaidUpCapitalInr } from '../search/search';
import type { SearchResultItem } from '../search/types';
import { formatExactInr, formatIncorporatedDate, matchTone, statusSlug } from './format';

export interface StateCardAction {
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: 'primary' | 'secondary';
}

export interface StateCardOptions {
  readonly tone: 'neutral' | 'error' | 'warning';
  readonly title: string;
  readonly body: string;
  readonly bullets?: readonly string[];
  readonly actions?: readonly StateCardAction[];
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function createSvgIcon(pathD: string, size = 18): SVGSVGElement {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', pathD);
  svg.appendChild(path);
  return svg;
}

export const ICON_PATHS = {
  search: 'M21 21l-4.35-4.35M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15z',
  clear: 'M18 6L6 18M6 6l12 12',
  copy: 'M9 9h10v10H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  check: 'M20 6L9 17l-5-5',
  alert: 'M12 9v4M12 17h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z',
} as const;

function createStatusBadge(status: string): HTMLSpanElement {
  const badge = createEl('span', `status-badge status-badge--${statusSlug(status)}`);
  const dot = createEl('span', 'status-dot');
  dot.setAttribute('aria-hidden', 'true');
  const label = createEl('span', undefined, status);
  badge.append(dot, label);
  return badge;
}

function createCinElement(item: SearchResultItem): HTMLElement {
  const cinText = item.company.companyNumber;
  const code = createEl('code', 'cin-value');

  if (item.kind === 'near-cin' && item.cinDiffs && item.cinDiffs.length > 0) {
    const diffPositions = new Set(item.cinDiffs.map((d) => d.position - 1));
    for (let i = 0; i < cinText.length; i++) {
      const ch = cinText[i];
      if (diffPositions.has(i)) {
        const mark = createEl('mark', 'cin-diff-char', ch);
        mark.setAttribute('title', `Differs at position ${i + 1}`);
        code.appendChild(mark);
      } else {
        code.appendChild(document.createTextNode(ch));
      }
    }
    return code;
  }

  code.textContent = cinText;
  return code;
}

function formatCinDiffSummary(item: SearchResultItem): string {
  if (!item.cinDiffs || item.cinDiffs.length === 0) return '';
  return item.cinDiffs
    .map((diff) => {
      const typed = diff.queryChar || 'nothing';
      const stored = diff.candidateChar || 'nothing';
      return `Position ${diff.position}: you typed "${typed}", record has "${stored}"`;
    })
    .join(' · ');
}

export function createResultCard(
  item: SearchResultItem,
  onCopyCin: (cin: string, button: HTMLButtonElement) => void,
): HTMLElement {
  const { company } = item;
  const tone = matchTone(item.kind);

  const card = createEl('article', `result-card result-card--${tone}`);

  // Header row: Company name + Status badge
  const header = createEl('div', 'card-header');
  const titleWrap = createEl('div', 'card-title-wrap');
  const title = createEl('h2', 'card-title', company.name);
  titleWrap.appendChild(title);
  header.append(titleWrap, createStatusBadge(company.status));
  card.appendChild(header);

  // Near-miss CIN alert banner
  if (item.kind === 'near-cin') {
    const warn = createEl('div', 'card-warning');
    warn.setAttribute('role', 'note');
    const warnIcon = createSvgIcon(ICON_PATHS.alert, 16);
    const warnCopy = createEl('div', 'card-warning-copy');
    const warnStrong = createEl(
      'strong',
      undefined,
      `Not an exact match — ${item.editDistance} ${item.editDistance === 1 ? 'character differs' : 'characters differ'}.`,
    );
    const diffLine = formatCinDiffSummary(item);
    warnCopy.appendChild(warnStrong);
    if (diffLine) {
      warnCopy.appendChild(createEl('span', 'card-warning-detail', `${diffLine}. Verify before relying on this record.`));
    }
    warn.append(warnIcon, warnCopy);
    card.appendChild(warn);
  } else if (tone !== 'browse') {
    // Match reason pill (clearly differentiated for exact, close, former, fuzzy)
    const reasonRow = createEl('div', 'card-reason-row');
    const badgePrefix =
      tone === 'exact'
        ? 'Exact'
        : tone === 'fuzzy'
          ? 'Close spelling'
          : tone === 'former'
            ? 'Former name'
            : 'Match';
    const badge = createEl('span', `match-pill match-pill--${tone}`);
    if (tone === 'fuzzy') {
      badge.setAttribute('aria-label', item.reason);
    } else {
      badge.setAttribute('aria-label', `${badgePrefix}: ${item.reason}`);
    }
    const dot = createEl('span', 'match-pill-marker');
    dot.setAttribute('aria-hidden', 'true');
    badge.append(dot, createEl('span', undefined, item.reason));
    reasonRow.appendChild(badge);
    card.appendChild(reasonRow);
  }

  // Former name row (always shown whenever present; highlighted if it matched)
  if (company.oldName) {
    const oldRow = createEl(
      'p',
      item.matchedField === 'oldName'
        ? 'card-former card-former--matched'
        : 'card-former',
    );
    oldRow.append(
      createEl('span', 'card-former-label', 'Formerly '),
      createEl('span', 'card-former-value', company.oldName),
    );
    card.appendChild(oldRow);
  }

  // Metadata definition list
  const meta = createEl('dl', 'card-meta');

  // CIN with copy button
  const cinItem = createEl('div', 'meta-item meta-item--cin');
  cinItem.appendChild(createEl('dt', 'meta-label', 'Company number (CIN)'));
  const cinDd = createEl('dd', 'meta-value meta-value--cin');
  const copyBtn = createEl('button', 'copy-btn');
  copyBtn.type = 'button';
  copyBtn.setAttribute('aria-label', `Copy CIN ${company.companyNumber}`);
  copyBtn.append(createSvgIcon(ICON_PATHS.copy, 14), createEl('span', 'copy-btn-label', 'Copy'));
  copyBtn.addEventListener('click', () => onCopyCin(company.companyNumber, copyBtn));
  cinDd.append(createCinElement(item), copyBtn);
  cinItem.appendChild(cinDd);

  // State
  const stateItem = createEl('div', 'meta-item');
  stateItem.append(
    createEl('dt', 'meta-label', 'State'),
    createEl('dd', 'meta-value', company.state),
  );

  // Incorporated date
  const incItem = createEl('div', 'meta-item');
  const incDd = createEl('dd', 'meta-value tabular');
  const time = createEl('time', undefined, formatIncorporatedDate(company.incorporated));
  time.dateTime = company.incorporated;
  time.title = company.incorporated;
  incDd.appendChild(time);
  incItem.append(createEl('dt', 'meta-label', 'Incorporated'), incDd);

  // Paid-up capital
  const capItem = createEl('div', 'meta-item');
  const capDd = createEl('dd', 'meta-value tabular', formatPaidUpCapitalInr(company.paidUpCapitalInr));
  capDd.title = `${formatExactInr(company.paidUpCapitalInr)} paid-up capital`;
  capItem.append(createEl('dt', 'meta-label', 'Paid-up capital'), capDd);

  meta.append(cinItem, stateItem, incItem, capItem);
  card.appendChild(meta);

  return card;
}

export function createStateCard(options: StateCardOptions): HTMLElement {
  const box = createEl('div', `state-card state-card--${options.tone}`);
  if (options.tone === 'error') {
    box.setAttribute('role', 'alert');
  }
  box.appendChild(createEl('h2', 'state-title', options.title));
  box.appendChild(createEl('p', 'state-body', options.body));

  if (options.bullets && options.bullets.length > 0) {
    const ul = createEl('ul', 'state-list');
    for (const bullet of options.bullets) {
      ul.appendChild(createEl('li', undefined, bullet));
    }
    box.appendChild(ul);
  }

  if (options.actions && options.actions.length > 0) {
    const row = createEl('div', 'state-actions');
    for (const action of options.actions) {
      const btn = createEl(
        'button',
        action.variant === 'primary' ? 'btn btn--primary' : 'btn btn--secondary',
        action.label,
      );
      btn.type = 'button';
      btn.addEventListener('click', action.onClick);
      row.appendChild(btn);
    }
    box.appendChild(row);
  }

  return box;
}

export function createLoadingSkeleton(count = 4): HTMLElement {
  const wrap = createEl('div', 'skeleton-list');
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');
  wrap.appendChild(createEl('span', 'visually-hidden', 'Loading companies dataset…'));

  for (let i = 0; i < count; i++) {
    const card = createEl('div', 'skeleton-card');
    card.setAttribute('aria-hidden', 'true');
    card.append(
      createEl('div', 'skeleton-line skeleton-line--title'),
      createEl('div', 'skeleton-line skeleton-line--short'),
      createEl('div', 'skeleton-grid'),
    );
    wrap.appendChild(card);
  }
  return wrap;
}
