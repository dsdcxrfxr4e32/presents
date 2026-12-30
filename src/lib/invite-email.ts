import "server-only";
import { sendEmail } from "./email";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The invitation to open a studio, sent when the founder types an email on his Platform page (30 Dec 2026). */
export function sendInviteEmail(to: string, from: string, link: string) {
  const text = [
    "Hello,", "",
    `${from} invites you to try presents.design, the place where an interior design studio keeps its products, suppliers and client presentations together.`, "",
    "It is free for you and for everyone on your team. Open your studio here:", link, "",
    "It takes a minute: your studio's name, your name and your email. There is no password. This link is for you alone and opens one studio; you add your colleagues from inside.",
  ].join("\n");
  const p = "margin:16px 0 0;font-size:15px;line-height:1.6;color:#2A2522";
  const html = `<!doctype html><html><body style="margin:0;background:#F7F4EF;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif">
  <div style="max-width:600px;margin:0 auto;padding:32px 20px">
    <div style="background:#FFFFFF;border:1px solid #E7E1D8;border-radius:20px;padding:32px">
      <a href="https://presents.design" style="text-decoration:none"><img src="https://presents.design/email/presents-logo.png" alt="presents.design" width="174" height="40" style="display:block;width:174px;height:40px;border:0"></a>
      <h1 style="margin:28px 0 0;font-family:Georgia,serif;font-weight:400;font-size:28px;line-height:1.2;color:#2A2522">You are invited to open your studio</h1>
      <p style="${p}">Hello,</p>
      <p style="${p}">${esc(from)} invites you to try presents.design, the place where an interior design studio keeps its products, suppliers and client presentations together.</p>
      <p style="${p}">It is free for you and for everyone on your team.</p>
      <div style="margin-top:28px"><a href="${esc(link)}" style="display:inline-block;background:#161616;color:#FFFFFF;text-decoration:none;font-size:15px;font-weight:500;padding:14px 26px;border-radius:10px">Open my studio</a></div>
      <p style="margin:24px 0 0;font-size:13px;line-height:1.6;color:#6F6459">It takes a minute: your studio's name, your name and your email. There is no password. This link is for you alone and opens one studio; you add your colleagues from inside.</p>
    </div>
  </div></body></html>`;
  return sendEmail({ to, subject: `${from.replace(/[\r\n]/g, " ")} invites you to presents.design`, text, html });
}
