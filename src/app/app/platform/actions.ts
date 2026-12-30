"use server";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isFounder } from "@/lib/platform";
import { requireSession } from "@/lib/session";
import { makeInvite, takeBackInvite } from "@/lib/studio-invites";

async function founderOnly() {
  if (!isFounder(await requireSession())) notFound();
}

export async function inviteStudio(form: FormData) {
  await founderOnly();
  const label = z.string().trim().min(1).max(80).safeParse(form.get("label"));
  if (label.success) await makeInvite(label.data);
  revalidatePath("/app/platform");
}

export async function cancelInvite(form: FormData) {
  await founderOnly();
  const id = z.string().uuid().safeParse(form.get("id"));
  if (id.success) await takeBackInvite(id.data);
  revalidatePath("/app/platform");
}
