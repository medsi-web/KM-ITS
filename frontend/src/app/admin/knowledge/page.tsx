import type { Metadata } from "next";
import KnowledgeAdmin from "./_components/KnowledgeAdmin";

export const metadata: Metadata = { title: "Kelola Knowledge | Portal KM ITS" };

export default function KnowledgeAdminPage() {
  return (
    <div className="mx-auto w-full max-w-[960px]">
      <h1 className="text-3xl font-semibold text-navy md:text-4xl">Kelola Knowledge Group</h1>
      <KnowledgeAdmin />
    </div>
  );
}
