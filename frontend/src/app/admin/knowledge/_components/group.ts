/** One item of `GET /api/admin/knowledge-groups` (see `adminGroup` in the backend). */
export type AdminGroup = {
  id: string;
  slug: string;
  ministryId: string;
  name: string;
  title: string;
  description: string;
  driveUrl: string;
  order: number;
  hidden: boolean;
  revision: number;
  documentCount: number;
};

export type GroupFields = Pick<
  AdminGroup,
  "ministryId" | "name" | "title" | "description" | "driveUrl" | "order" | "hidden"
>;

export function readFields(form: FormData): GroupFields {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  return {
    ministryId: text("ministryId"),
    name: text("name"),
    title: text("title"),
    description: text("description"),
    driveUrl: text("driveUrl"),
    order: Number(text("order")),
    hidden: form.has("hidden"),
  };
}

// PATCH only what changed, so an untouched ministry or URL is not re-validated.
export function changedFields(next: GroupFields, current: GroupFields): Partial<GroupFields> {
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => current[key as keyof GroupFields] !== value),
  );
}
