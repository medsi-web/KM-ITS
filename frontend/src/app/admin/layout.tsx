import type { Metadata } from "next";
import type { ReactNode } from "react";
import Footer from "../_components/Footer";
import Navbar from "../_components/Navbar";

export const metadata: Metadata = { robots: { index: false } };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Navbar />
      <div className="flex flex-1 flex-col bg-white">
        <main className="flex flex-1 flex-col px-5 pb-16 pt-28 md:px-[5.7%] md:pt-[111px]">
          {children}
        </main>
      </div>
      <Footer />
    </>
  );
}
