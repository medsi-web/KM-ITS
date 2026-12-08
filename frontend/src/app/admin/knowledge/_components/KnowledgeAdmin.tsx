"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { changedFields, type AdminGroup, type GroupFields } from "./group";
import GroupForm from "./GroupForm";
import { button, danger, Modal, primary } from "./ui";

const messages: Record<string, string> = {
  INVALID_KNOWLEDGE_GROUP: "Data belum sesuai",
  KNOWLEDGE_GROUP_EXISTS: "Kementerian ini sudah punya group.",
  KNOWLEDGE_GROUP_SLUG_TAKEN: "Nama ini menghasilkan alamat yang sudah dipakai group lain.",
  KNOWLEDGE_GROUP_CHANGED: "Group sudah diubah orang lain. Tutup form ini, lalu buka lagi.",
  KNOWLEDGE_GROUP_NOT_FOUND: "Group ini sudah dihapus.",
  KNOWLEDGE_NOT_INITIALIZED: "Database belum disiapkan. Jalankan pnpm archives:setup.",
  CSRF_REJECTED: "Buka situs ini dari alamat resmi portal, lalu coba lagi.",
};

// Full page load on purpose, so no admin or login state survives.
function leave(path: string) {
  window.location.assign(path);
}

/** Calls the API from the browser; throws a message that is ready to show. */
async function api<T>(path: string, method = "GET", csrf = "", body?: object): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      ...(csrf && { "X-CSRF-Token": csrf }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  }).catch(() => {
    throw new Error("Tidak dapat terhubung ke server. Periksa koneksi Anda.");
  });
  const json = await res.json().catch(() => null);
  if (res.ok) return json.data;
  const code: string = json?.error?.code;
  if (res.status === 401) leave("/login");
  if (code === "PASSWORD_CHANGE_REQUIRED") leave("/login/ganti-password");
  // The validation message names the offending field, so keep it.
  const detail = code === "INVALID_KNOWLEDGE_GROUP" ? `: ${json.error.message}` : "";
  throw new Error((messages[code] ?? "Terjadi gangguan. Coba lagi nanti.") + detail);
}

type Data = {
  username: string;
  csrf: string;
  items: AdminGroup[];
  unassigned: string[];
};

async function load(): Promise<Data> {
  const me = await api<{ account: { username: string }; csrfToken: string }>("/api/auth/me");
  // shortcut: first page only (one group per ministry); paginate past 100 groups.
  const list = await api<{ items: AdminGroup[]; unassignedMinistries: string[] }>(
    "/api/admin/knowledge-groups?limit=100",
  );
  return { username: me.account.username, csrf: me.csrfToken, items: list.items, unassigned: list.unassignedMinistries };
}

export default function KnowledgeAdmin() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<AdminGroup | "new" | null>(null);
  const [removing, setRemoving] = useState<AdminGroup | null>(null);
  const [pending, setPending] = useState(false);

  const reload = () =>
    load().then(
      (next) => {
        setData(next);
        setError("");
      },
      (e: Error) => setError(e.message),
    );

  useEffect(() => {
    load().then(setData, (e: Error) => setError(e.message));
  }, []);

  if (!data) {
    return error ? (
      <div role="alert" className="mt-8 flex flex-col items-start gap-3">
        <p className="text-danger">{error}</p>
        <button type="button" onClick={reload} className={button}>
          Coba lagi
        </button>
      </div>
    ) : (
      <p role="status" className="mt-8 text-[#5b6270]">
        Memuat...
      </p>
    );
  }

  const { csrf, items, unassigned } = data;
  const edited = editing === "new" ? undefined : (editing ?? undefined);

  async function save(fields: GroupFields) {
    try {
      if (edited) {
        const changes = changedFields(fields, edited);
        if (Object.keys(changes).length) {
          await api(`/api/admin/knowledge-groups/${edited.id}`, "PATCH", csrf, { revision: edited.revision, ...changes });
        }
      } else {
        await api("/api/admin/knowledge-groups", "POST", csrf, fields);
      }
    } catch (e) {
      await reload();
      return (e as Error).message;
    }
    setEditing(null);
    setNotice(`Group “${fields.name}” disimpan.`);
    await reload();
    return "";
  }

  async function remove(group: AdminGroup) {
    setPending(true);
    setNotice("");
    try {
      await api(`/api/admin/knowledge-groups/${group.id}`, "DELETE", csrf);
      setNotice(`Group “${group.name}” dihapus.`);
      await reload();
    } catch (e) {
      await reload();
      setError((e as Error).message);
    }
    setRemoving(null);
    setPending(false);
  }

  async function logout() {
    try {
      await api("/api/auth/logout", "POST", csrf);
      leave("/login");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-[#5b6270]">
          Masuk sebagai <span className="font-semibold text-[#1e2229]">{data.username}</span>
        </p>
        <div className="flex gap-3">
          <button type="button" onClick={logout} className={button}>
            Keluar
          </button>
          <button
            type="button"
            disabled={!unassigned.length}
            onClick={() => {
              setNotice("");
              setEditing("new");
            }}
            className={primary}
          >
            Tambah group
          </button>
        </div>
      </div>
      {!unassigned.length && (
        <p className="mt-2 text-[13px] text-[#737373]">
          {items.length
            ? "Semua kementerian terdaftar sudah punya group."
            : "Belum ada kementerian terdaftar di archive.sources, jadi group belum bisa dibuat."}
        </p>
      )}

      <div role="status" aria-live="polite">
        {notice && <p className="mt-4 rounded-lg bg-icon-tint px-3 py-2 text-sm text-navy">{notice}</p>}
      </div>
      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      {items.length === 0 ? (
        <p className="mt-10 text-center text-[#5b6270]">Belum ada knowledge group.</p>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {items.map((group) => (
            <li key={group.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#e5e5e5] p-4">
              <div className="min-w-0">
                <h2 className="break-words font-semibold text-[#1e2229]">
                  {group.name}
                  {group.hidden && (
                    <span className="ml-2 rounded bg-[#e5e5e5] px-2 py-0.5 text-xs text-[#525252]">Tersembunyi</span>
                  )}
                </h2>
                <p className="text-[13px] text-[#737373]">
                  {group.ministryId} • {group.documentCount} dokumen • urutan {group.order}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {!group.hidden && (
                  <Link href={`/knowledge/${group.slug}`} className={button}>
                    Lihat
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setNotice("");
                    setEditing(group);
                  }}
                  className={button}
                >
                  Ubah
                </button>
                <button type="button" onClick={() => setRemoving(group)} className={`${button} text-danger`}>
                  Hapus
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <GroupForm
          group={edited}
          ministries={edited ? [...new Set([edited.ministryId, ...unassigned])] : unassigned}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}

      {removing && (
        <Modal title={`Hapus ${removing.name}?`} onClose={() => setRemoving(null)}>
          <p className="mt-2 text-sm text-[#525252]">
            Group ini hilang dari halaman Knowledge. Dokumen di Arsip tidak ikut terhapus.
          </p>
          <div className="mt-5 flex justify-end gap-3">
            <button type="button" onClick={() => setRemoving(null)} className={button}>
              Batal
            </button>
            <button type="button" disabled={pending} onClick={() => remove(removing)} className={danger}>
              Hapus group
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
