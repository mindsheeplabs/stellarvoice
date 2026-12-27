// Every email this site sends goes through here, to Google's Workspace relay.
//
// The relay knows our server by its IP address, so there is no username, password or key.
// It only accepts mail from a listed server, with a From address on a domain in our
// Workspace. There is deliberately no second mail service: a refused email is an error the
// caller must handle.
//
// Optional env: SMTP_HOST, SMTP_PORT (defaults below suit the live site).
import nodemailer from 'nodemailer';

// Exactly one plain address. Commas, brackets and quotes could otherwise add recipients.
const ONE_ADDRESS = /^[^\s@,;:<>()[\]"\\]+@[^\s@,;:<>()[\]"\\]+\.[^\s@,;:<>()[\]"\\]+$/;

const domainOf = (from) => /@([a-z0-9.-]+)>?\s*$/i.exec(from ?? '')?.[1];
// Mail servers quote addresses in their replies; keep people's names out of the log.
const mask = (text) => String(text ?? '').replace(/[^\s<>@"']+@/g, '***@').slice(0, 300);

let transport;
function getTransport(from) {
    transport ??= nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp-relay.gmail.com',
        port: Number(process.env.SMTP_PORT) || 587,
        secure: false,
        requireTLS: true,           // never send over a connection that failed to upgrade
        name: domainOf(from),
        // A visitor is waiting on this, so a silent mail server must not hold the form for minutes.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });
    return transport;
}

/**
 * Who gets the alert for a form. When the person filling it in is on the team themselves it is
 * one of our own tests, so only they are told.
 */
export function teamFor(visitor, team) {
    const own = team.filter((a) => a.toLowerCase() === String(visitor ?? '').trim().toLowerCase());
    return own.length ? own : team;
}

/**
 * Sends one email. Never throws: resolves with { data: { id } } or { error: { code, message } }.
 * From is always FROM_EMAIL; an address typed into a form can only be a recipient or Reply-To.
 */
export async function sendMail({ to, replyTo, subject, html }) {
    const from = process.env.FROM_EMAIL;
    const recipients = [].concat(to ?? []);
    if (!from) return { error: { code: 'NO_FROM', message: 'FROM_EMAIL is not set' } };
    if (!recipients.length || !recipients.every((a) => ONE_ADDRESS.test(a))) {
        return { error: { code: 'BAD_RECIPIENT', message: 'Not a single plain email address' } };
    }
    try {
        const info = await getTransport(from).sendMail({
            from,
            to: recipients,
            // An odd Reply-To is left out, never a reason to lose the email: the address is in the body too.
            ...(ONE_ADDRESS.test(replyTo ?? '') ? { replyTo } : {}),
            subject,
            html,
        });
        // Accepted for some recipients and refused for others still counts as sent, but say so.
        if (info.rejected?.length) {
            const why = (info.rejectedErrors ?? []).map((e) => mask(e.response || e.message)).join(' | ');
            console.error(`[mail] ${info.rejected.length} of ${recipients.length} recipients refused: ${mask(info.rejected.join(', '))} ${why}`);
        }
        return { data: { id: info.messageId } };
    } catch (e) {
        return { error: { code: e.responseCode || e.code || 'UNKNOWN', message: mask(e.response || e.message) } };
    }
}
