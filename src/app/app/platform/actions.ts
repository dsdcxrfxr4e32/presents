"use server";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { sendInviteEmail } from "@/lib/invite-email";
import { isFounder } from "@/lib/platform";
import { requireSession } from "@/lib/session";
import { inviteUrl, makeInvite, noteEmailed, takeBackInvite, waitingInvite } from "@/lib/studio-invites";

export type InviteSaid = { error?: string; ok?: string; typed?: string };

async function founderOnly() {
  const s = await requireSession();
  if (!isFounder(s)) notFound();
  return s;
}

/** One email address is all he types: presents makes the link and sends it (founder, 30 Dec 2026). */
export async function inviteStudio(_prev: InviteSaid, form: FormData): Promise<InviteSaid> {
  const { user } = await founderOnly();
  const id = form.get("id");
  const typed = String(form.get("email") ?? "");
  let invite;
  if (id) {
    invite = z.string().uuid().safeParse(id).success ? await waitingInvite(String(id)) : null;
    if (!invite?.email) { revalidatePath("/app/platform"); return { error: "This invitation is no longer waiting." }; }
  } else {
    const email = z.string().trim().toLowerCase().email().safeParse(typed);
    if (!email.success) return { error: "That email address doesn't look right.", typed };
    invite = await makeInvite(email.data);
    if (invite === "taken") return { error: "This person already has a studio on presents.design.", typed };
  }
  const to = invite.email!;
  const sent = await sendInviteEmail(to, user.fullName, inviteUrl(invite.token)).then(() => true, (e) => { console.error("invitation email failed", e); return false; });
  if (sent) await noteEmailed(invite.id);
  revalidatePath("/app/platform");
  return sent ? { ok: `Invitation sent to ${to}.` } : { error: `The email to ${to} didn't go out. Press "Send again" below, or copy the link and send it yourself.` };
}

export async function cancelInvite(form: FormData) {
  await founderOnly();
  const id = z.string().uuid().safeParse(form.get("id"));
  if (id.success) await takeBackInvite(id.data);
  revalidatePath("/app/platform");
}
