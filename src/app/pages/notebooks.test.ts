// @vitest-environment happy-dom
// 生詞本的筆記本：切換、新增、改名、刪除、改單字放哪幾本、匯出 txt。
// 收藏資料用假的（真的在語料庫的共用模組裡測）。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Notebook } from '../../lol-shared-types.ts';
import { word } from '../../review/fixtures.ts';

const cards = [word('orb', { addedAt: new Date(2026, 9, 1) }), word('minion', { addedAt: new Date(2026, 9, 3) }), word('heal', { addedAt: new Date(2026, 9, 2) })];
let books: Notebook[] = [];
let members = new Map<string, string[]>();

const collection = Object.assign(new EventTarget(), {
  notebooks: () => books,
  notebooksOf: (id: string) => members.get(id) ?? [],
  createNotebook: vi.fn(async (name: string) => {
    const nb = { id: 'nb2', name, createdAt: '' };
    books = [...books, nb];
    return nb;
  }),
  renameNotebook: vi.fn(async () => {}),
  deleteNotebook: vi.fn(async (id: string) => void (books = books.filter((b) => b.id !== id))),
  setWordNotebooks: vi.fn(async (id: string, ids: string[]) => void members.set(id, ids)),
  remove: vi.fn(async () => {}),
});

vi.mock('../../shared.ts', () => ({
  shared: () => ({
    learningStore: () => ({ listCards: async () => [...cards], listReviewLogs: async () => [] }),
    lookupWord: async (key: string) => ({ surface: key, lemma: key, entry: { t: `${key} 的釋義` } }),
    collection,
  }),
}));

const saveText = vi.fn(async (_text: string, _name: string) => 'shared' as const);
vi.mock('../../backup.ts', async (original) => ({ ...(await original<object>()), saveText: (text: string, name: string) => saveText(text, name) }));

const { PageWords } = await import('./words.ts');

async function mount() {
  const page = new PageWords();
  document.body.append(page);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await page.updateComplete;
  return page;
}

const tabs = (page: HTMLElement) => [...page.querySelectorAll<HTMLButtonElement>('.notebook-tabs button')];
const titles = (page: HTMLElement) => [...page.querySelectorAll('.card-title')].map((t) => t.textContent!.trim());
const button = (page: HTMLElement, label: string) => [...page.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent!.trim() === label);

async function click(page: HTMLElement & { updateComplete: Promise<boolean> }, el: HTMLElement | undefined) {
  el!.click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await page.updateComplete;
}

beforeEach(() => {
  books = [
    { id: 'default', name: '預設', createdAt: '' },
    { id: 'nb1', name: '英雄技能', createdAt: '' },
  ];
  members = new Map([
    ['word:minion', ['default', 'nb1']],
    ['word:heal', ['default']],
    ['word:orb', ['default']],
  ]);
  vi.clearAllMocks();
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('生詞本的筆記本', () => {
  it('選單列出全部和每一本，後面是字數；選一本只列這本的字', async () => {
    const page = await mount();
    expect(tabs(page).map((t) => t.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['全部 3', '預設 3', '英雄技能 1', '＋ 新增']);
    expect(titles(page)).toEqual(['minion', 'heal', 'orb']);
    await click(page, tabs(page)[2]);
    expect(titles(page)).toEqual(['minion']);
  });

  it('每個單字顯示在哪幾本', async () => {
    const page = await mount();
    const tags = [...page.querySelector('.card-row')!.querySelectorAll('.notebook-tag')].map((t) => t.textContent);
    expect(tags).toEqual(['預設', '英雄技能']);
  });

  it('選了一本才有改名、刪除；「預設」不能刪', async () => {
    const page = await mount();
    expect(button(page, '改名')).toBeUndefined();
    await click(page, tabs(page)[1]);
    expect(button(page, '改名')).toBeDefined();
    expect(button(page, '刪除筆記本')).toBeUndefined();
    await click(page, tabs(page)[2]);
    expect(button(page, '刪除筆記本')).toBeDefined();
  });

  it('新增筆記本：輸入名稱後新增並切過去', async () => {
    vi.stubGlobal('prompt', () => '裝備');
    const page = await mount();
    await click(page, button(page, '＋ 新增'));
    expect(collection.createNotebook).toHaveBeenCalledWith('裝備');
    expect(page.querySelector('.notebook-tabs button.on')?.textContent).toContain('裝備');
  });

  it('改名失敗（例如同名）顯示原因', async () => {
    vi.stubGlobal('prompt', () => '預設');
    collection.renameNotebook.mockRejectedValueOnce(new Error('已經有一本叫「預設」的筆記本'));
    const page = await mount();
    await click(page, tabs(page)[2]);
    await click(page, button(page, '改名'));
    expect(page.querySelector('.notice.error')?.textContent).toBe('已經有一本叫「預設」的筆記本');
  });

  it('刪除筆記本：先問，刪完回到全部', async () => {
    let asked = '';
    vi.stubGlobal('confirm', (text: string) => ((asked = text), true));
    const page = await mount();
    await click(page, tabs(page)[2]);
    await click(page, button(page, '刪除筆記本'));
    expect(asked).toContain('「英雄技能」');
    expect(collection.deleteNotebook).toHaveBeenCalledWith('nb1');
    expect(page.querySelector('.notebook-tabs button.on')?.textContent).toContain('全部');
  });

  it('改單字放在哪幾本：只剩一本時那一格不能取消，勾另一本就多放一本', async () => {
    const page = await mount();
    const heal = page.querySelectorAll('.card-row')[1] as HTMLElement;
    await click(page, [...heal.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '筆記本'));
    const boxes = [...page.querySelectorAll<HTMLInputElement>('.notebook-edit input')];
    expect(boxes.map((b) => [b.checked, b.disabled])).toEqual([
      [true, true],
      [false, false],
    ]);
    boxes[1].checked = true;
    boxes[1].dispatchEvent(new Event('change'));
    await page.updateComplete;
    expect(collection.setWordNotebooks).toHaveBeenCalledWith('word:heal', ['default', 'nb1']);
  });

  it('匯出 txt：匯出目前這本，不管搜尋框；全部就是所有單字', async () => {
    const page = await mount();
    page.query = 'zzz';
    await click(page, tabs(page)[2]);
    await click(page, button(page, '匯出 txt'));
    expect(saveText).toHaveBeenLastCalledWith('minion\n', expect.stringMatching(/^英雄技能-\d{8}\.txt$/));
    expect(page.querySelector('.notice.ok')?.textContent).toBe('已匯出「英雄技能」1 個單字。');

    await click(page, tabs(page)[0]);
    await click(page, button(page, '匯出 txt'));
    expect(saveText).toHaveBeenLastCalledWith('minion\nheal\norb\n', expect.stringMatching(/^全部單字-\d{8}\.txt$/));
  });

  it('句子卡分頁沒有筆記本和匯出 txt', async () => {
    const page = await mount();
    page.tab = 'sentence';
    await page.updateComplete;
    expect(page.querySelector('.notebook-bar')).toBeNull();
    expect(button(page, '匯出 txt')).toBeUndefined();
    expect(button(page, '匯出備份')).toBeDefined();
  });
});
