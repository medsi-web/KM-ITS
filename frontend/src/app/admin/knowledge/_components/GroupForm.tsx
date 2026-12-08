"use client";

import { useState, type FormEvent } from "react";
import { readFields, type AdminGroup, type GroupFields } from "./group";
import { button, input, Modal, primary } from "./ui";

export default function GroupForm({
  group,
  ministries,
  onSave,
  onClose,
}: {
  /** `undefined` creates a new group. */
  group?: AdminGroup;
  ministries: string[];
  /** Resolves to an error message, or `""` on success. */
  onSave: (fields: GroupFields) => Promise<string>;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = readFields(new FormData(e.currentTarget));
    setPending(true);
    setError("");
    setError(await onSave(fields));
    setPending(false);
  }

  const label = "flex flex-col gap-1 text-sm font-semibold text-[#1e2229]";

  return (
    <Modal title={group ? `Ubah ${group.name}` : "Tambah group"} onClose={onClose}>
      <form onSubmit={onSubmit} className="mt-4 flex flex-col gap-4">
        <label className={label}>
          Kementerian
          <select name="ministryId" required defaultValue={group?.ministryId} className={input}>
            {ministries.map((id) => (
              <option key={id}>{id}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Nama
          <input name="name" required maxLength={120} defaultValue={group?.name} className={input} />
        </label>
        <label className={label}>
          Judul halaman (opsional)
          <input name="title" maxLength={200} defaultValue={group?.title} className={input} />
        </label>
        <label className={label}>
          Deskripsi
          <textarea name="description" required maxLength={2000} rows={4} defaultValue={group?.description} className={`${input} h-auto py-2`} />
        </label>
        <label className={label}>
          Link Google Drive
          <input
            name="driveUrl"
            type="url"
            required
            maxLength={500}
            pattern="https://(drive|docs)\.google\.com/.*"
            title="Link https://drive.google.com/... atau https://docs.google.com/..."
            placeholder="https://drive.google.com/drive/folders/..."
            defaultValue={group?.driveUrl}
            className={input}
          />
        </label>
        <label className={label}>
          Urutan (angka kecil tampil lebih dulu)
          <input name="order" type="number" required min={0} max={10000} step={1} defaultValue={group?.order ?? 0} className={input} />
        </label>
        <label className="flex items-center gap-2 text-sm text-[#1e2229]">
          <input name="hidden" type="checkbox" defaultChecked={group?.hidden} />
          Sembunyikan dari publik
        </label>

        {error && (
          <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className={button}>
            Batal
          </button>
          <button type="submit" disabled={pending} className={primary}>
            {pending ? "Menyimpan..." : "Simpan"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
