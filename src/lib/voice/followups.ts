import { getFreeDb } from "@/lib/free/db";

export interface CallFollowup {
  id: string;
  at: string;
  phone: string;
  firstName: string;
  bookingUrl: string;
  email?: string;
  contactId?: string;
  sms: "pending" | "queued" | "skipped" | "failed";
  detail?: string;
}

const KIND = "call-followups";

function read(): CallFollowup[] {
  return getFreeDb()?.readDoc<CallFollowup[]>("local", KIND) ?? [];
}

function write(rows: CallFollowup[]): void {
  getFreeDb()?.writeDoc("local", KIND, rows.slice(0, 200));
}

export function saveFollowup(row: CallFollowup): void {
  write([row, ...read().filter((item) => item.id !== row.id)]);
}

export function findFollowup(id: string, phone: string): CallFollowup | null {
  const digits = phone.replace(/\D/g, "").slice(-10);
  return read().find((item) => item.id === id || (digits.length >= 10 && item.phone.replace(/\D/g, "").slice(-10) === digits && item.sms === "pending")) ?? null;
}

export function markFollowup(id: string, sms: CallFollowup["sms"], detail?: string): void {
  write(read().map((item) => (item.id === id ? { ...item, sms, detail } : item)));
}
