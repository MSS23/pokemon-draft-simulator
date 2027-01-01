import { signedInOnServer } from "@/lib/server-signed-in";
import { CreateDraft } from "./CreateDraft";

export default async function CreateDraftPage() {
  return <CreateDraft signedIn={await signedInOnServer()} />;
}
