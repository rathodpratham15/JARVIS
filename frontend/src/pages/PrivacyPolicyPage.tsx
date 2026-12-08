import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

const SECTIONS = [
  {
    title: '1. Who we are',
    body: 'JARVIS is a self-hosted and personal AI operating system interface designed to connect conversational chat, voice, computer vision, research, and automation tools under your direct control.',
  },
  {
    title: '2. Data we collect',
    body: 'Depending on the integrations and capabilities you enable, JARVIS stores conversation history, notes, reminders, contacts, semantic memories, scheduled prompts, and optional face embeddings on your configured backend.',
  },
  {
    title: '3. Third-party AI services',
    body: 'When you select cloud model providers (such as Gemini, Groq, OpenAI, or Meta-hosted endpoints), prompt content is transmitted to those providers solely to generate responses in accordance with their API data policies.',
  },
  {
    title: '4. Camera and microphone',
    body: 'Camera and microphone streams are requested only when you explicitly invoke Vision, Voice mode, dictation, or a scoped event scanner link. Media is never recorded silently in the background.',
  },
  {
    title: '5. Data sharing',
    body: 'We do not sell, rent, or broker personal data. Outbound actions such as sending emails, WhatsApp messages, or executing third-party integrations occur only when authorized by you and, for sensitive tools, after explicit confirmation.',
  },
  {
    title: '6. Data retention',
    body: 'Your data remains on your configured JARVIS server until you delete individual records, clear chat history, or purge your account. Temporary event scanner links expire automatically according to their JWT expiration time.',
  },
  {
    title: '7. Security',
    body: 'API requests are authenticated using short-lived Bearer JWT tokens with refresh rotation. High-risk host capabilities such as Camera Vision and Computer Use are disabled by default and enforced through explicit capability toggles.',
  },
  {
    title: '8. Children’s privacy',
    body: 'JARVIS is intended for adult personal productivity and technical workflows and is not directed to children under 13 years of age.',
  },
  {
    title: '9. Your rights',
    body: 'You may export diagnostics, revoke integration tokens (Google Workspace, Spotify, Home Assistant), disable semantic memory, or clear stored conversations and face profiles at any time from Settings and Permissions.',
  },
  {
    title: '10. Changes',
    body: 'We may update this Privacy Policy as new capabilities or integrations are introduced. Material revisions will be reflected by an updated effective date on this page.',
  },
  {
    title: '11. Contact',
    body: 'For privacy inquiries, self-hosting guidance, or data deletion requests, contact your JARVIS instance administrator or reach out via the support email configured in your deployment.',
  },
];

export function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-white dark:bg-[#212121] text-[#0d0d0d] dark:text-[#ececec] px-4 sm:px-8 py-10">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="space-y-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm text-[#676767] dark:text-[#9b9b9b] hover:text-[#0d0d0d] dark:hover:text-[#ececec]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </Link>
          <h1 className="text-2xl sm:text-3xl font-semibold">Privacy Policy</h1>
          <p className="text-sm text-[#676767] dark:text-[#9b9b9b]">
            Effective date: December 2026
          </p>
        </div>

        <div className="space-y-6">
          {SECTIONS.map((sec) => (
            <section
              key={sec.title}
              className="pb-6 border-b border-black/10 dark:border-white/10 last:border-b-0 space-y-2"
            >
              <h2 className="text-base font-semibold">{sec.title}</h2>
              <p className="text-sm text-[#404040] dark:text-[#d4d4d4] leading-relaxed">
                {sec.body}
              </p>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
