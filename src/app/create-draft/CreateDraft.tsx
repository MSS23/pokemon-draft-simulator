"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Shield } from "lucide-react";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { LoadingScreen } from "@/components/ui/loading-states";
import { useAuth } from "@/contexts/AuthContext";

// Its own chunk: signed-out visitors never see the form.
const CreateDraftForm = dynamic(() => import("./CreateDraftForm").then((m) => m.CreateDraftForm), {
  loading: () => <SidebarLayout><LoadingScreen title="Setting Up Draft..." description="Preparing draft configuration." /></SidebarLayout>,
});

/** `signedIn` is the server's answer and decides what shows until Clerk has loaded in the browser. */
export function CreateDraft({ signedIn }: { signedIn: boolean | null }) {
  const searchParams = useSearchParams();
  const { user, loading } = useAuth();
  const member = loading ? signedIn : !!user;

  if (member) return <CreateDraftForm />;
  if (member === null) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Checking authentication..." />
      </SidebarLayout>
    );
  }

  const search = searchParams.toString();
  const authQuery = `?redirect_url=${encodeURIComponent(`/create-draft${search && `?${search}`}`)}`;
  return (
    <SidebarLayout>
      <div className="min-h-[65dvh] bg-background flex items-center justify-center p-4">
        <Card className="max-w-md w-full">
          <CardHeader>
            <CardTitle role="heading" aria-level={1} className="flex items-center gap-2">
              <Shield className="h-6 w-6 text-yellow-500" />
              Create a draft with a free account
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              You need an account to create and manage draft rooms. It lets you:
            </p>
            <ul className="text-sm text-muted-foreground space-y-1.5 list-disc list-inside">
              <li>Host drafts and control the room</li>
              <li>Track your draft history</li>
              <li>Manage league seasons after drafting</li>
            </ul>
          </CardContent>
          <CardFooter className="flex flex-col gap-3 [&>a]:min-h-11 [&>a]:w-full">
            <Button asChild>
              <Link href={`/sign-up${authQuery}`}>Create free account</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/sign-in${authQuery}`}>Sign in</Link>
            </Button>
            <Button asChild variant="ghost">
              <Link href="/mock-draft">Try a mock draft</Link>
            </Button>
          </CardFooter>
        </Card>
      </div>
    </SidebarLayout>
  );
}
