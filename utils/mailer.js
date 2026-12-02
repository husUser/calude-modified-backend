// Small wrapper around nodemailer so the batch notification code can be
// tested without a real mail server. Same Gmail settings as the rest of the app.
const nodemailer = require('nodemailer');

let transport = null; // lazily created; tests replace it with setTransport()

function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      service: 'gmail',
      port: 465,
      secure: true,
      auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS },
      tls: { rejectUnauthorized: false },
    });
  }
  return transport;
}

function setTransport(t) {
  transport = t;
}

async function sendMail(details) {
  return getTransport().sendMail({ from: process.env.EMAIL_USER, ...details });
}

module.exports = { sendMail, setTransport };
