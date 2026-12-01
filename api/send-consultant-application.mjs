import { createHash } from 'node:crypto';

const RECIPIENT = 'support@cyberbench.io';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s<>@,;"\\]+@[^\s<>@,;"\\]+\.[^\s<>@,;"\\]+$/;
const SPECIALTIES = ['SOC & SIEM', 'Incident Response', 'Identity & Zero Trust',
  'Vulnerability Management', 'Security & Compliance', 'Security Architecture', 'Other'];
const AVAILABILITY = ['Under 10 hours/week', '10–20 hours/week', '20–40 hours/week', 'Full time', 'Project based'];
const escapeHtml = (value) => value.replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[c]);

function field(body, name, limit, optional = false, multiline = false) {
  const value = body[name] ?? '';
  if (typeof value !== 'string') throw new Error(`Please check ${name}.`);
  const text = value.trim();
  const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
  if ((!optional && !text) || text.length > limit || controls.test(text)) {
    throw new Error(`Please check ${name} (maximum ${limit} characters).`);
  }
  return text;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const reply = (status, data) => res.status(status).json(data);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(405, { error: 'Use POST to submit a consultant application.' });
  }
  // These checks reduce browser spam. Apply a firewall rate limit for public traffic.
  const origins = (process.env.CONSULTANT_ALLOWED_ORIGINS || process.env.TICKET_ALLOWED_ORIGINS ||
    'https://cyberbench.io,https://www.cyberbench.io').split(',').map((s) => s.trim());
  if (!origins.includes(req.headers.origin)) {
    return reply(403, { error: 'Please submit from the CyberBench website.' });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    return reply(415, { error: 'A JSON request is required.' });
  }
  let application;
  try {
    const raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body)
      ? req.body.toString('utf8') : JSON.stringify(req.body);
    if (!raw || Buffer.byteLength(raw) > 49152) return reply(413, { error: 'Application is too large.' });
    const body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid application.');
    if (body.website) throw new Error('Unable to submit this application.');
    application = {
      fullname: field(body, 'fullname', 150), email: field(body, 'email', 254),
      phone: field(body, 'phone', 60, true), location: field(body, 'location', 150),
      specialty: field(body, 'specialty', 40), experience: field(body, 'experience', 2),
      availability: field(body, 'availability', 30), certifications: field(body, 'certifications', 1000, true),
      profile: field(body, 'profile', 500, true), summary: field(body, 'summary', 6000, false, true),
      requestId: field(body, 'requestId', 36).toLowerCase(),
    };
    if (!EMAIL.test(application.email)) throw new Error('Please enter a valid email address.');
    if (!SPECIALTIES.includes(application.specialty)) throw new Error('Please choose a specialty.');
    if (!AVAILABILITY.includes(application.availability)) throw new Error('Please choose your availability.');
    if (!/^\d{1,2}$/.test(application.experience) || Number(application.experience) > 60) {
      throw new Error('Experience must be a whole number from 0 to 60.');
    }
    if (!UUID.test(application.requestId)) throw new Error('Please refresh this page and try again.');
    if (application.profile) {
      const url = new URL(application.profile);
      if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) {
        throw new Error('Profile or resume link must use HTTPS without a username or password.');
      }
    }
  } catch (error) {
    return reply(400, { error: error instanceof SyntaxError ? 'Invalid application data.' :
      error instanceof TypeError ? 'Please check the profile or resume URL.' : error.message });
  }
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const sender = process.env.CYBERBENCH_EMAIL_FROM?.trim();
  if (!apiKey || !sender || /[\r\n]/.test(sender)) {
    console.error('Consultant application email configuration is missing or invalid.');
    return reply(503, { error: 'Email is temporarily unavailable. Please contact support@cyberbench.io.' });
  }
  const reference = `CB-APP-${application.requestId}`;
  const fields = [
    ['Reference', reference], ['Name', application.fullname], ['Email', application.email],
    ['Phone', application.phone || 'Not provided'], ['Location / time zone', application.location],
    ['Primary specialty', application.specialty], ['Experience', `${application.experience} years`],
    ['Availability', application.availability], ['Certifications', application.certifications || 'Not provided'],
    ['Profile / resume link', application.profile || 'Not provided'],
  ];
  const text = ['NEW CYBERBENCH CONSULTANT APPLICATION', '',
    ...fields.map(([label, value]) => `${label}: ${value}`), '', 'EXPERIENCE & INTEREST', application.summary, '',
    'Reply to this email to contact the applicant.',
    'Submitted through the public CyberBench consultant application form. Applicant details are unverified.',
    'This application does not create an account or grant portal access.',
  ].join('\n');
  const rows = fields.map(([label, value]) => `<tr><th align="left" style="padding:10px;border-bottom:1px solid #dbe5ef;color:#526477;vertical-align:top">${label}</th><td style="padding:10px;border-bottom:1px solid #dbe5ef;overflow-wrap:anywhere">${escapeHtml(value)}</td></tr>`).join('');
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#eef3f8;font-family:Arial,sans-serif;color:#14283e"><div style="max-width:700px;margin:auto;background:white;border-radius:12px;overflow:hidden"><div style="padding:24px;background:#0b1a2b;color:white"><div style="color:#7fc7ff;font-weight:bold;letter-spacing:1px">CYBERBENCH</div><h1 style="font-size:24px;margin:12px 0 0">New consultant application</h1></div><div style="padding:24px"><table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table><h2 style="font-size:18px;margin-top:28px">Experience &amp; interest</h2><div style="white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f7fb;padding:18px;border-radius:8px">${escapeHtml(application.summary)}</div><p style="font-size:14px">Reply to this email to contact the applicant.</p><p style="font-size:12px;color:#526477">Submitted through the public CyberBench consultant application form. Applicant details are unverified. This application does not create an account or grant portal access.</p></div></div></body></html>`;
  const digest = createHash('sha256').update(JSON.stringify(application)).digest('hex');
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
        'Idempotency-Key': `cyberbench-consultant/${digest}` },
      body: JSON.stringify({ from: sender, to: [RECIPIENT], reply_to: application.email,
        subject: `[CyberBench] Consultant application — ${application.fullname}`, html, text }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.id) {
      // Provider error names are diagnostic codes. Never log raw bodies or applicant data.
      const errorType = /^[a-z_]{1,60}$/.test(result?.name || '') ? result.name : 'unknown';
      console.error('Consultant application email provider rejected request.', { status: response.status, errorType });
      return reply(502, { error: 'Unable to confirm sending. Please try again or email support@cyberbench.io.' });
    }
    return reply(200, { ok: true, reference });
  } catch {
    console.error('Consultant application email provider connection failed.');
    return reply(503, { error: 'Unable to confirm sending. Please try again or email support@cyberbench.io.' });
  }
}
