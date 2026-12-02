export interface Fact {
  id: string;
  fact: string;
  source: string;
  fact_date: string; // YYYY-MM-DD
  created_at: string; // ISO
  updated_at: string; // ISO
  superseded_by: string | null;
}

export type CurrentFact = Fact & { superseded_by: null };
