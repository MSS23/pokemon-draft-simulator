import { headers } from "next/headers";
import { restoringScript } from "@/lib/restoring";
import { accountOnServer } from "@/lib/server-signed-in";
import { unsentKey } from "@/lib/unsent-input";
import { CreateDraft } from "./CreateDraft";
import { CREATE_FORM } from "./saved-setup";

export default async function CreateDraftPage() {
  const [account, requestHeaders] = await Promise.all([accountOnServer(), headers()]);
  return (
    <>
      {account && (
        <script nonce={requestHeaders.get("x-nonce") ?? undefined} dangerouslySetInnerHTML={{ __html: restoringScript("localStorage", unsentKey(account, CREATE_FORM)) }} />
      )}
      <CreateDraft signedIn={account === null ? null : !!account} account={account} />
    </>
  );
}
