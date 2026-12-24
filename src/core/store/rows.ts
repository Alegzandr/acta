/** Column lists and row shapes shared by the domain modules. */
import type { Author, ContactRef, Report, Stamp } from "../model.ts";

export const STAMP_COLS =
  "uuid, created_at AS createdAt, updated_at AS updatedAt, updated_by AS updatedBy, deleted_at AS deletedAt, deleted_by AS deletedBy";

export interface ReportRow {
  reportId: number | null;
  reportName: string | null;
  reportTrashed: number | null;
  reportedAt: number | null;
  reportedBy: Author | null;
}

/** The contact a record of `table` reports to. */
export const reportContactCols = (table: string) =>
  `${table}.report_contact_id AS reportId,
   (SELECT c.name FROM contacts c WHERE c.id = ${table}.report_contact_id) AS reportName,
   (SELECT c.deleted_at IS NOT NULL FROM contacts c WHERE c.id = ${table}.report_contact_id) AS reportTrashed`;

export const reportCols = (table: string) =>
  `${reportContactCols(table)}, ${table}.reported_at AS reportedAt, ${table}.reported_by AS reportedBy`;

type ContactColumns = Pick<ReportRow, "reportId" | "reportName" | "reportTrashed">;

export const contactRef = (row: ContactColumns): ContactRef | null =>
  row.reportId === null
    ? null
    : { id: row.reportId, name: row.reportName ?? "", inTrash: row.reportTrashed === 1 };

/** Replaces the report columns of a row by its `report`. */
export function withReport<T extends ReportRow>(row: T): Omit<T, keyof ReportRow> & { report: Report } {
  const { reportId, reportName, reportTrashed, reportedAt, reportedBy, ...rest } = row;
  const report = { to: contactRef({ reportId, reportName, reportTrashed }), at: reportedAt, by: reportedBy };
  return { ...rest, report };
}

export type { Stamp };
