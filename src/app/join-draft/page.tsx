import { Suspense } from "react";
import type { Metadata } from "next";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { JoinDraftForm } from "./JoinDraftForm";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const INVITE_TITLE = "Join a Pokémon draft on DraftPokemon";

/**
 * Per-invite link preview (Discord, iMessage, X). It lives here rather than in
 * layout.tsx because layouts do not receive searchParams. Without a valid
 * ?code the layout's static metadata applies.
 */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const raw = (await searchParams).code;
  const code = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!/^[A-Z0-9]{6}$/.test(code)) return {};
  const image = `/api/og/invite?code=${code}`;
  const description = `You've been invited to a Pokémon draft. Join with room code ${code} (free account required).`;
  return {
    title: { absolute: INVITE_TITLE },
    description,
    openGraph: {
      title: INVITE_TITLE,
      description,
      url: `/join-draft?code=${code}`,
      images: [{ url: image, width: 1200, height: 630 }],
    },
    twitter: { card: "summary_large_image", title: INVITE_TITLE, description, images: [image] },
  };
}

export default function JoinDraftPage() {
  return (
    <Suspense
      fallback={
        <SidebarLayout>
          <div className="min-h-screen flex items-center justify-center">
            Loading...
          </div>
        </SidebarLayout>
      }
    >
      <JoinDraftForm />
    </Suspense>
  );
}
