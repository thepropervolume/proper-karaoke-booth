export type ShowReportPeriod = '30' | '90' | 'all';
export type ShowReportSummary = {
  id: string; startedAt: number; durationMs: number; tracks: number; singers: number;
  photos: number; applause: number; active: boolean;
};
export type ShowReportPage = {
  totals: { shows: number; durationMs: number; tracks: number };
  rows: ShowReportSummary[]; page: number; pageCount: number; active: boolean;
};
export type ShowReportDetails = {
  tracks: { id: string; songId: string; title: string; artist: string }[];
  page: number; pageCount: number;
};
