import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, getToken, getUser } from "../api/client.js";

const PILOT_TERMS_APPROVED = import.meta.env.VITE_PILOT_TERMS_APPROVED === "true";
const DEMO_AUDIO_URL = import.meta.env.VITE_DEMO_AUDIO_URL || "";

const transcript = [
  ["Receptionist", "Thanks for calling. I’m the AI receptionist helping with appointment requests. What can I help with?"],
  ["Caller", "I need someone to look at a bathroom faucet that keeps dripping."],
  ["Receptionist", "I can take the details. Is the property in the company’s service area, and is this a routine repair rather than an active leak?"],
  ["Caller", "Yes, it’s in the service area. It’s just a steady drip."],
  ["Receptionist", "Thank you. I have a routine faucet repair request. I can offer one of the appointment windows the plumbing company reserved for LeadRescue."],
  ["Caller", "The Wednesday afternoon window works."],
  ["Receptionist", "I’ve recorded that request for Wednesday afternoon. The plumbing company will receive these details and can follow up if anything changes."],
];

const faq = [
  ["Can I keep my existing number?", "Often, but it depends on your phone provider and its forwarding options. We confirm compatibility and test the routing before a pilot."],
  ["How are appointments offered?", "You approve specific service types, areas, and reserved appointment windows. LeadRescue does not promise technician routing or external calendar availability that has not been configured and tested."],
  ["What happens with an urgent call?", "The assistant follows the escalation rule you approve. It does not claim to dispatch emergency service or invent availability."],
  ["What about existing customers, vendors, or job applicants?", "Those calls follow the message or routing instructions you approve and stay separate from new-customer appointment reporting."],
  ["Will callers know they are speaking with AI?", "Yes. The greeting identifies the assistant as AI. We do not claim that callers cannot tell."],
  ["Can I end the pilot or limit usage?", "The pilot length, minute cap, forwarding rollback, and any monthly allowance are written down before activation. Ending a pilot should return calls to your tested normal handling."],
  ["What is guaranteed?", "We configure and test the agreed call flow. A captured request or booking is not guaranteed closed work or revenue, and call delivery still depends on phone and internet providers."],
];

function getVisitorId() {
  const key = "lr_public_visitor";
  try {
    let value = localStorage.getItem(key);
    if (!value) {
      value = crypto.randomUUID();
      localStorage.setItem(key, value);
    }
    return value;
  } catch {
    return "anonymous";
  }
}

function attribution() {
  const params = new URLSearchParams(window.location.search);
  return {
    source: params.get("utm_source") || "direct",
    medium: params.get("utm_medium") || null,
    campaign: params.get("utm_campaign") || null,
    landingPath: window.location.pathname,
  };
}

function recordEvent(eventName, dedupeKey) {
  return api("/api/public/events", {
    method: "POST",
    body: { eventName, visitorId: getVisitorId(), dedupeKey, attribution: attribution() },
  }).catch(() => {});
}

function DemoSection() {
  const [started, setStarted] = useState(false);
  function handlePlay() {
    if (started) return;
    setStarted(true);
    recordEvent("demo_play", `demo_play:${getVisitorId()}`);
  }
  return (
    <section id="demo" className="sales-section sales-demo" aria-labelledby="demo-title">
      <div className="sales-section-heading">
        <p className="sales-eyebrow">Demonstration — fictional customer</p>
        <h2 id="demo-title">Hear the boundaries, not a sales stunt.</h2>
        <p>This routine plumbing example shows the intended call flow. It is not a customer result or performance claim.</p>
      </div>
      <div className="sales-demo-grid">
        <div className="sales-card sales-audio-card">
          {DEMO_AUDIO_URL ? <><audio controls preload="metadata" onPlay={handlePlay} aria-label="Fictional customer call demonstration"><source src={DEMO_AUDIO_URL} />Your browser does not support audio playback. The full transcript is available below.</audio><p className="sales-muted">Playback starting records a demo play. It does not indicate how much was heard or buying intent.</p></> : <div className="sales-unavailable" role="status"><span aria-hidden="true">▶</span><div><strong>Recorded sample coming soon</strong><br />No approved audio file has been supplied, so playback is intentionally unavailable.</div></div>}
          <details className="sales-transcript"><summary>Read the accessible transcript</summary><div>{transcript.map(([speaker, line], index) => <p key={index}><strong>{speaker}:</strong> {line}</p>)}</div></details>
        </div>
        <aside className="sales-card sales-summary" aria-label="Example call summary"><p className="sales-eyebrow">Example summary</p><dl><div><dt>Service request</dt><dd>Routine dripping faucet repair</dd></div><div><dt>Area</dt><dd>Inside the approved service area</dd></div><div><dt>Urgency</dt><dd>Routine; no active water emergency reported</dd></div><div><dt>Requested time</dt><dd>Owner-reserved Wednesday afternoon window</dd></div></dl></aside>
      </div>
    </section>
  );
}

function PilotForm() {
  const empty = { name: "", business: "", website: "", email: "", callbackPhone: "", callbackRequested: false, missedCallProcess: "", company: "" };
  const [form, setForm] = useState(empty);
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("");
  const started = useRef(false);
  function update(event) {
    const { name, type, checked, value } = event.target;
    setForm((current) => ({ ...current, [name]: type === "checkbox" ? checked : value }));
    if (!started.current) { started.current = true; recordEvent("pilot_form_started", `pilot_form_started:${getVisitorId()}`); }
  }
  async function submit(event) {
    event.preventDefault(); setStatus("submitting"); setMessage("");
    try {
      const result = await api("/api/public/pilot-inquiries", { method: "POST", body: { ...form, attribution: attribution(), visitorId: getVisitorId() } });
      setStatus("success"); setMessage(result.message); setForm(empty);
      recordEvent("pilot_form_submitted", `pilot_form_submitted:${result.inquiryId}`);
    } catch (error) { setStatus("error"); setMessage(error.message || "We could not save your inquiry. Please try again."); }
  }
  return (
    <section id="pilot-form" className="sales-section sales-form-section" aria-labelledby="form-title">
      <div><p className="sales-eyebrow">A short conversation first</p><h2 id="form-title">Discuss a pilot</h2><p>Tell us how missed calls work today. No account, payment, or marketing SMS enrollment is required.</p></div>
      <form className="sales-card sales-form" onSubmit={submit} onChange={update}>
        <div className="sales-form-grid"><label>Your name<input name="name" value={form.name} maxLength="100" autoComplete="name" required /></label><label>Business<input name="business" value={form.business} maxLength="160" autoComplete="organization" required /></label><label>Website<input name="website" value={form.website} type="url" maxLength="300" placeholder="https://" autoComplete="url" required /></label><label>Email<input name="email" value={form.email} type="email" maxLength="254" autoComplete="email" required /></label></div>
        <label>What happens when you miss a call? <span>(optional)</span><textarea name="missedCallProcess" value={form.missedCallProcess} maxLength="1500" rows="4" /></label>
        <label>Callback number <span>(optional)</span><input name="callbackPhone" value={form.callbackPhone} type="tel" maxLength="30" autoComplete="tel" /></label>
        {form.callbackPhone && <label className="sales-check"><input name="callbackRequested" type="checkbox" checked={form.callbackRequested} required /> I am asking LeadRescue to call this number about this inquiry. This is not consent to recurring marketing texts.</label>}
        <label className="sales-honeypot" aria-hidden="true">Company fax<input name="company" value={form.company} tabIndex="-1" autoComplete="off" /></label>
        <button className="sales-button sales-primary" type="submit" disabled={status === "submitting"}>{status === "submitting" ? "Saving…" : "Send inquiry"}</button>
        {message && <p className={`sales-form-message ${status}`} role="status">{message}</p>}
        <p className="sales-fine">We use these details only to respond to your pilot inquiry. See our <Link to="/privacy">privacy policy</Link>.</p>
      </form>
    </section>
  );
}

export default function Landing() {
  const navigate = useNavigate();
  useEffect(() => { const user = getUser(); if (getToken() && user?.subscriptionStatus === "active") navigate("/dashboard", { replace: true }); }, [navigate]);
  return (
    <main className="sales-page">
      <nav className="sales-nav" aria-label="Main navigation"><a className="sales-brand" href="#top"><img src="/logo.svg" alt="" />LeadRescue</a><div><a href="#how-it-works">How it works</a><a href="#faq">FAQ</a><Link to="/login">Customer login</Link></div></nav>
      <section id="top" className="sales-hero"><div><p className="sales-eyebrow">Overflow and after-hours call handling for residential plumbing firms</p><h1>Keep working. Let customer calls get answered.</h1><p className="sales-lede">LeadRescue’s AI receptionist handles calls you can’t take, collects the job details, and books routine service appointments into times you approve.</p><div className="sales-actions"><a className="sales-button sales-primary" href="#demo">Hear a sample call</a><a className="sales-button sales-secondary" href="#pilot-form">Discuss a pilot</a></div><p className="sales-supporting">Configured around your services, service area, and escalation rules.</p></div><div className="sales-hero-panel" aria-label="Owner-controlled call handling boundaries"><p className="sales-eyebrow">You set the boundaries</p><ul><li>Approved services and service area</li><li>Reserved appointment windows</li><li>Urgent-call escalation rules</li><li>Overflow or after-hours routing</li></ul><p>Existing-number routing depends on your phone provider and must be confirmed and tested.</p></div></section>
      <DemoSection />
      <section id="how-it-works" className="sales-section" aria-labelledby="steps-title"><div className="sales-section-heading"><p className="sales-eyebrow">How it works</p><h2 id="steps-title">A controlled handoff, configured with you.</h2></div><div className="sales-steps"><article><span>1</span><h3>Your team gets the first chance to answer</h3><p>For a verified overflow setup, your normal phones ring first. After-hours routing can instead send calls directly to LeadRescue during the schedule you approve.</p></article><article><span>2</span><h3>LeadRescue handles the unanswered call</h3><p>The AI disclosure, questions, supported requests, service area, and escalation rules are configured in advance.</p></article><article><span>3</span><h3>You receive the details and approved appointment</h3><p>Routine requests can use only the windows you reserve. Anything outside the rules is captured for review, not falsely confirmed.</p></article></div></section>
      <section id="pilot-terms" className="sales-section sales-pilot" aria-labelledby="pilot-title"><div><p className="sales-eyebrow">Founder-reviewed pilot</p><h2 id="pilot-title">Test one agreed call flow before scaling.</h2><p>The founder configures the flow and checks the first calls. Support hours and escalation expectations are agreed in writing around the founder’s college schedule before any customer traffic is connected.</p></div><div className="sales-card sales-pilot-card">{PILOT_TERMS_APPROVED ? <><strong>Approved pilot terms</strong><ul><li>14 days or 100 voice minutes, whichever comes first</li><li>No setup charge</li><li>No payment until the first verified qualifying appointment during the pilot</li><li>Monthly price and allowance agreed before activation</li><li>End without payment if the milestone is not reached</li></ul></> : <><strong>Commercial terms are not yet published</strong><p>The pilot length, usage cap, milestone, monthly price, allowance, and cancellation path will be shown and agreed in writing before activation. Nothing on this page starts a trial or creates a payment obligation.</p></>}<p>A booking is a captured opportunity, not guaranteed closed work or revenue.</p><a href="#pilot-form">Discuss the written pilot terms →</a></div></section>
      <section id="faq" className="sales-section" aria-labelledby="faq-title"><div className="sales-section-heading"><p className="sales-eyebrow">Clear before connected</p><h2 id="faq-title">Frequently asked questions</h2></div><div className="sales-faq">{faq.map(([question, answer]) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div></section>
      <PilotForm />
      <footer className="sales-footer"><a className="sales-brand" href="#top"><img src="/logo.svg" alt="" />LeadRescue</a><div><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/subscribe">Existing plans</Link><Link to="/login">Customer login</Link></div><p>© {new Date().getFullYear()} LeadRescue</p></footer>
    </main>
  );
}
