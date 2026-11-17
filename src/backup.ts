// 匯出／匯入備份、匯出筆記本 txt。iPad 上用分享選單「儲存到檔案」；不支援時改成下載。
import type { ExportFile, WordCard } from './lol-shared-types.ts';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (now: Date) => `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;

export function backupFileName(now: Date): string {
  return `lol-english-備份-${ymd(now)}-${pad(now.getHours())}${pad(now.getMinutes())}.json`;
}

/** 筆記本 txt 的檔名，例如「英雄技能-20261117.txt」；檔名不能用的符號換成底線 */
export function txtFileName(notebook: string, now: Date): string {
  return `${notebook.replace(/[\\/:*?"<>|]/g, '_')}-${ymd(now)}.txt`;
}

/** 筆記本 txt 的內容：一行一個英文單字（原形），照傳進來的順序 */
export function wordsTxt(cards: WordCard[]): string {
  return cards.length ? `${cards.map((c) => c.lemma).join('\n')}\n` : '';
}

export interface BackupSummary {
  words: number;
  sentences: number;
  reviewLogs: number;
  exportedAt: string;
}

/** 匯入前先看檔案內容；不是這個 App 的備份就丟出錯誤 */
export function summarizeBackup(data: unknown): BackupSummary {
  const file = data as Partial<ExportFile> | null;
  if (!file || file.app !== 'lol-english' || !Array.isArray(file.cards) || !Array.isArray(file.reviewLogs)) {
    throw new Error('這不是 LoL 英語的備份檔');
  }
  return {
    words: file.cards.filter((c) => c.kind === 'word').length,
    sentences: file.cards.filter((c) => c.kind === 'sentence').length,
    reviewLogs: file.reviewLogs.length,
    exportedAt: String(file.exportedAt ?? ''),
  };
}

export type SaveResult = 'shared' | 'downloaded' | 'cancelled';

export function saveBackup(file: ExportFile, now = new Date()): Promise<SaveResult> {
  return saveFile(JSON.stringify(file, null, 2), backupFileName(now), 'application/json');
}

export function saveText(text: string, name: string): Promise<SaveResult> {
  // 字串存成 Blob 一律是 UTF-8；類型只寫 text/plain，iPad 的分享選單才認得
  return saveFile(text, name, 'text/plain');
}

async function saveFile(content: string, name: string, type: string): Promise<SaveResult> {
  const blob = new Blob([content], { type });
  const asFile = new File([blob], name, { type });
  if (navigator.canShare?.({ files: [asFile] })) {
    try {
      await navigator.share({ files: [asFile], title: name });
      return 'shared';
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') return 'cancelled';
      // 分享失敗（例如等太久失去點擊授權）就改用下載
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
