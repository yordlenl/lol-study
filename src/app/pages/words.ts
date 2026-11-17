// 生詞本：單字卡、句子卡兩個分頁，可以搜尋、刪除、匯出備份。
// 單字卡分筆記本：切換、新增、改名、刪除筆記本，改單字放在哪幾本，把一本匯出成 txt。
import { html, nothing } from 'lit';
import type { DictWord, Notebook, ReviewLog, SentenceCard, StudyCard, WordCard } from '../../lol-shared-types.ts';
import { saveBackup, saveText, txtFileName, wordsTxt } from '../../backup.ts';
import { describeDue } from '../../review/days.ts';
import { isNew } from '../../review/queue.ts';
import { missCounts } from '../../review/stats.ts';
import { shared } from '../../shared.ts';
import { LightElement } from '../light.ts';

export function matchesCard(card: StudyCard, query: string, definition = ''): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const fields =
    card.kind === 'word' ? [card.word, card.lemma, definition] : [card.text.en, card.text.zh_TW, card.text.zh_CN];
  return fields.some((f) => f.toLowerCase().includes(q));
}

/** 「全部」不是一本筆記本，只是不分本 */
export const ALL = 'all';

export class PageWords extends LightElement {
  static properties = {
    tab: { attribute: false },
    cards: { state: true },
    logs: { state: true },
    definitions: { state: true },
    query: { state: true },
    message: { state: true },
    error: { state: true },
    notebook: { state: true },
    editing: { state: true },
  };

  declare tab: 'word' | 'sentence';
  declare cards: StudyCard[] | undefined;
  declare logs: ReviewLog[];
  declare definitions: Map<string, DictWord | null>;
  declare query: string;
  declare message: string;
  declare error: string;
  /** 目前看哪一本（ALL 是全部） */
  declare notebook: string;
  /** 正在改「放在哪幾本」的單字卡 id */
  declare editing: string | null;

  constructor() {
    super();
    this.tab = 'word';
    this.logs = [];
    this.definitions = new Map();
    this.query = '';
    this.message = '';
    this.error = '';
    this.notebook = ALL;
    this.editing = null;
  }

  private onCollection = () => this.requestUpdate();

  async connectedCallback() {
    super.connectedCallback();
    shared().collection.addEventListener('change', this.onCollection);
    await this.load();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    shared().collection.removeEventListener('change', this.onCollection);
  }

  private get notebooks(): Notebook[] {
    return shared().collection.notebooks();
  }

  private inNotebook(card: WordCard, notebook: string) {
    return notebook === ALL || shared().collection.notebooksOf(card.id).includes(notebook);
  }

  /** 做一件會失敗的事（名稱重複之類），失敗就顯示原因 */
  private async attempt(action: () => Promise<void>) {
    this.message = '';
    this.error = '';
    try {
      await action();
    } catch (error) {
      this.error = (error as Error).message;
    }
  }

  private pickNotebook(id: string) {
    this.notebook = id;
    this.message = '';
    this.error = '';
  }

  private createNotebook() {
    const name = prompt('新筆記本的名稱（最多 20 個字）');
    if (name == null) return;
    return this.attempt(async () => {
      this.notebook = (await shared().collection.createNotebook(name)).id;
    });
  }

  private renameNotebook(notebook: Notebook) {
    const name = prompt('筆記本的新名稱（最多 20 個字）', notebook.name);
    if (name == null || name.trim() === notebook.name) return;
    return this.attempt(() => shared().collection.renameNotebook(notebook.id, name));
  }

  private deleteNotebook(notebook: Notebook, words: WordCard[]) {
    const only = words.filter((c) => {
      const ids = shared().collection.notebooksOf(c.id);
      return ids.length === 1 && ids[0] === notebook.id;
    }).length;
    const moved = only ? `只在這本的 ${only} 個單字會搬到「${this.notebooks[0].name}」，複習進度不會變。` : '單字不會被刪掉。';
    if (!confirm(`確定要刪除「${notebook.name}」筆記本嗎？${moved}`)) return;
    return this.attempt(async () => {
      await shared().collection.deleteNotebook(notebook.id);
      this.notebook = ALL;
    });
  }

  private toggleWordNotebook(card: WordCard, notebook: string, on: boolean) {
    const now = shared().collection.notebooksOf(card.id);
    const next = on ? [...now, notebook] : now.filter((n) => n !== notebook);
    return this.attempt(() => shared().collection.setWordNotebooks(card.id, next));
  }

  /** 把目前這本（或全部）的單字匯出成 txt，不管搜尋框 */
  private async exportTxt(words: WordCard[]) {
    const list = words.filter((c) => this.inNotebook(c, this.notebook));
    const name = this.notebook === ALL ? '全部單字' : (this.notebooks.find((n) => n.id === this.notebook)?.name ?? '單字');
    await this.attempt(async () => {
      if (!list.length) throw new Error('這本筆記本還沒有單字。');
      const result = await saveText(wordsTxt(list), txtFileName(name, new Date()));
      if (result !== 'cancelled') this.message = `已匯出「${name}」${list.length} 個單字。`;
    });
  }

  private async load() {
    const store = shared().learningStore();
    const [cards, logs] = await Promise.all([store.listCards(), store.listReviewLogs()]);
    this.cards = cards.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    this.logs = logs;
    const words = cards.filter((c): c is WordCard => c.kind === 'word');
    const looked = await Promise.all(words.map(async (c) => [c.lemma, (await shared().lookupWord(c.lemma)).entry] as const));
    this.definitions = new Map(looked);
  }

  private async deleteCard(card: StudyCard) {
    const name = card.kind === 'word' ? card.lemma : card.text.en;
    if (!confirm(`確定要從生詞本刪除「${name}」嗎？`)) return;
    await shared().collection.remove(card.id);
    this.cards = this.cards!.filter((c) => c.id !== card.id);
  }

  private async exportAll() {
    this.error = '';
    const result = await saveBackup(await shared().learningStore().exportAll());
    this.message = result === 'cancelled' ? '' : '備份檔已匯出。';
  }

  private status(card: StudyCard) {
    const misses = missCounts(this.logs).get(card.id) ?? 0;
    const due = isNew(card) ? '新卡，還沒複習' : `下次複習 ${describeDue(card.fsrs.due, new Date())}`;
    return html`<span>${due}</span>${misses ? html`<span>答錯 ${misses} 次</span>` : nothing}`;
  }

  private wordRow(card: WordCard) {
    const def = this.definitions.get(card.lemma);
    const inside = shared().collection.notebooksOf(card.id);
    const editing = this.editing === card.id;
    return html`<li class="card-row">
      <div class="card-main">
        <div class="card-title" lang="en">${card.lemma}<lol-speak-button .word=${card.lemma}></lol-speak-button>${card.word !== card.lemma ? html`<span class="hint">（${card.word}）</span>` : nothing}</div>
        <div class="card-def">${def?.t?.split('\n')[0] ?? ''}</div>
        <div class="card-notebooks">${this.notebooks.filter((n) => inside.includes(n.id)).map((n) => html`<span class="notebook-tag">${n.name}</span>`)}</div>
        <div class="card-meta">${card.context?.source.label?.zh_TW ? html`<span>出自 ${card.context.source.label.zh_TW}</span>` : nothing}${this.status(card)}</div>
      </div>
      <div class="card-actions">
        <button type="button" class="secondary small" aria-expanded=${editing} @click=${() => (this.editing = editing ? null : card.id)}>筆記本</button>
        <button type="button" class="danger small" @click=${() => this.deleteCard(card)}>刪除</button>
      </div>
      ${editing
        ? html`<div class="notebook-edit" role="group" aria-label="放在哪幾本筆記本">
            ${this.notebooks.map((n) => {
              const on = inside.includes(n.id);
              return html`<label class="notebook-check">
                <input type="checkbox" .checked=${on} ?disabled=${on && inside.length === 1} @change=${(e: Event) => this.toggleWordNotebook(card, n.id, (e.target as HTMLInputElement).checked)} />
                ${n.name}
              </label>`;
            })}
            <p class="hint">至少要放在一本。</p>
          </div>`
        : nothing}
    </li>`;
  }

  private notebookBar(words: WordCard[]) {
    const count = (id: string) => words.filter((c) => this.inNotebook(c, id)).length;
    const current = this.notebooks.find((n) => n.id === this.notebook);
    const tab = (id: string, label: string) =>
      html`<button type="button" class=${this.notebook === id ? 'on' : ''} aria-pressed=${this.notebook === id} @click=${() => this.pickNotebook(id)}>
        ${label} <span class="count">${count(id)}</span>
      </button>`;
    return html`<div class="notebook-bar">
      <div class="segmented notebook-tabs" role="group" aria-label="筆記本">
        ${tab(ALL, '全部')} ${this.notebooks.map((n) => tab(n.id, n.name))}
        <button type="button" class="add-notebook" @click=${this.createNotebook}>＋ 新增</button>
      </div>
      ${current
        ? html`<div class="notebook-actions">
            <button type="button" class="secondary small" @click=${() => this.renameNotebook(current)}>改名</button>
            ${current.id === this.notebooks[0].id
              ? nothing
              : html`<button type="button" class="danger small" @click=${() => this.deleteNotebook(current, words)}>刪除筆記本</button>`}
          </div>`
        : nothing}
    </div>`;
  }

  private sentenceRow(card: SentenceCard) {
    return html`<li class="card-row">
      <div class="card-main">
        <div class="card-title" lang="en">${card.text.en}</div>
        <div class="card-def">${card.text.zh_TW}</div>
        <div class="card-meta">${card.source.label?.zh_TW ? html`<span>出自 ${card.source.label.zh_TW}</span>` : nothing}${this.status(card)}</div>
      </div>
      <button type="button" class="danger small" @click=${() => this.deleteCard(card)}>刪除</button>
    </li>`;
  }

  private emptyText() {
    if (this.query) return '找不到符合的卡片。';
    if (this.tab === 'word' && this.notebook !== ALL) return '這本筆記本還沒有單字。點英文單字，按「收藏單字」就能選這本收進來。';
    return '還沒有卡片。到語料庫點單字或按「收藏句子」就會出現在這裡。';
  }

  render() {
    if (!this.cards) return html`<p class="notice">載入中…</p>`;
    const words = this.cards.filter((c): c is WordCard => c.kind === 'word');
    const sentences = this.cards.filter((c): c is SentenceCard => c.kind === 'sentence');
    // 選的筆記本被刪掉（例如在別的分頁）就回到全部
    if (this.notebook !== ALL && !this.notebooks.some((n) => n.id === this.notebook)) this.notebook = ALL;
    const list =
      this.tab === 'word'
        ? words.filter((c) => this.inNotebook(c, this.notebook) && matchesCard(c, this.query, this.definitions.get(c.lemma)?.t ?? ''))
        : sentences.filter((c) => matchesCard(c, this.query));
    return html`
      <div class="toolbar">
        <div class="tabs">
          <a href="#/words" class=${this.tab === 'word' ? 'current' : ''}>單字卡 ${words.length}</a>
          <a href="#/words/sentences" class=${this.tab === 'sentence' ? 'current' : ''}>句子卡 ${sentences.length}</a>
        </div>
        <input
          class="search"
          type="search"
          placeholder="搜尋（中文或英文）"
          .value=${this.query}
          @input=${(e: InputEvent) => (this.query = (e.target as HTMLInputElement).value)}
        />
        ${this.tab === 'word' ? html`<button type="button" class="secondary" @click=${() => this.exportTxt(words)}>匯出 txt</button>` : nothing}
        <button type="button" class="secondary" @click=${this.exportAll}>匯出備份</button>
      </div>
      ${this.tab === 'word' ? this.notebookBar(words) : nothing}
      ${this.message ? html`<p class="notice ok">${this.message}</p>` : nothing}
      ${this.error ? html`<p class="notice error">${this.error}</p>` : nothing}
      ${list.length
        ? html`<ul class="card-list panel">
            ${list.map((c) => (c.kind === 'word' ? this.wordRow(c) : this.sentenceRow(c)))}
          </ul>`
        : html`<p class="notice">${this.emptyText()}</p>`}
    `;
  }
}

customElements.define('page-words', PageWords);
