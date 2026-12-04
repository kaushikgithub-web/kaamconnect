"use client";

import React, { useState } from "react";
import {
  HelpCircle,
  PhoneCall,
  Mail,
  MessageSquare,
  ShieldCheck,
  ChevronDown,
  Send,
  CheckCircle2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function HelpAndSupportPage() {
  const { t } = useLanguage();
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [ticketSent, setTicketSent] = useState(false);

  const faqs = [
    {
      qEn: "How does the OTP Handshake work?",
      qHi: "OTP हैंडशेक कैसे काम करता है?",
      aEn: "You receive two distinct OTPs: a Start OTP to share when the pro arrives at your door, and a Completion OTP to share ONLY after the service is properly completed to your satisfaction.",
      aHi: "आपको दो कोड मिलते हैं: स्टार्ट OTP कारीगर के घर पहुंचने पर दें, और कम्प्लीशन OTP केवल तभी दें जब काम पूरी तरह संतोषजनक हो चुका हो।",
    },
    {
      qEn: "What if the service technician does not arrive on time?",
      qHi: "यदि कारीगर समय पर न पहुंचे तो क्या होगा?",
      aEn: "Our system tracks technicians in real-time. If there is a delay beyond 15 minutes, you can call them directly from the tracking page or request an immediate alternative technician free of charge.",
      aHi: "सिस्टम द्वारा लाइव ट्रैकिंग उपलब्ध है। 15 मिनट से अधिक देरी पर आप सीधे बात कर सकते हैं अथवा तुरंत अन्य कारीगर बुला सकते हैं।",
    },
    {
      qEn: "What does the 7-Day Warranty cover?",
      qHi: "7-दिन की वारंटी में क्या शामिल है?",
      aEn: "If the exact repair issue recurs within 7 days of service completion, a verified pro will visit and fix it again with zero additional labor charge.",
      aHi: "काम पूरा होने के 7 दिन के भीतर वही समस्या दोबारा आने पर निशुल्क पुनः सुधार किया जाएगा।",
    },
    {
      qEn: "Can I pay via cash or UPI after the job is done?",
      qHi: "क्या काम पूरा होने पर कैश या UPI से भुगतान कर सकते हैं?",
      aEn: "Yes! Zero advance payment is required for standard services. You pay directly after inspecting the work using Razorpay UPI, cards or direct cash.",
      aHi: "हाँ! किसी एडवांस की आवश्यकता नहीं है। काम देखने के बाद ही UPI या नकद भुगतान करें।",
    },
  ];

  const handleTicketSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setTicketSent(true);
    setTimeout(() => setTicketSent(false), 3000);
  };

  return (
    <div className="min-h-screen bg-slate-50 py-12">
      <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-600 bg-brand-50 px-3 py-1 rounded-full border border-brand-200">
            <HelpCircle className="h-3.5 w-3.5" />
            <span>{t("24x7 Customer Care & Safety", "सहायता व शिकायत निवारण")}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-navy-950 tracking-tight">
            {t("How can we help you today?", "हम आपकी क्या सहायता कर सकते हैं?")}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            {t(
              "Speak to our dedicated support agents or check answers to frequently asked questions.",
              "कस्टमर केयर से तुरंत संपर्क करें अथवा सामान्य प्रश्नोत्तर देखें।"
            )}
          </p>
        </div>

        {/* Contact Channels Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="flex flex-col items-center text-center p-5 rounded-3xl bg-white border border-slate-200/80 shadow-card">
            <div className="h-12 w-12 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mb-3">
              <PhoneCall className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-navy-950">{t("Toll-Free Phone", "टोल-फ्री फोन")}</h4>
            <p className="text-xs text-slate-500 mt-1">1800-123-5226</p>
            <span className="text-[10px] text-emerald-600 font-semibold mt-1">7 AM - 10 PM Everyday</span>
          </div>

          <div className="flex flex-col items-center text-center p-5 rounded-3xl bg-white border border-slate-200/80 shadow-card">
            <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
              <MessageSquare className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-navy-950">{t("WhatsApp Support", "व्हाट्सएप सपोर्ट")}</h4>
            <p className="text-xs text-slate-500 mt-1">+91 98123 45678</p>
            <span className="text-[10px] text-slate-400 mt-1">Instant Chat Support</span>
          </div>

          <div className="flex flex-col items-center text-center p-5 rounded-3xl bg-white border border-slate-200/80 shadow-card">
            <div className="h-12 w-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-3">
              <Mail className="h-6 w-6" />
            </div>
            <h4 className="text-sm font-bold text-navy-950">{t("Email Helpdesk", "ईमेल हेल्पडेस्क")}</h4>
            <p className="text-xs text-slate-500 mt-1">support@kaamconnect.in</p>
            <span className="text-[10px] text-slate-400 mt-1">Response within 2 hours</span>
          </div>
        </div>

        {/* FAQs */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-card space-y-4">
          <h2 className="text-xl font-bold text-navy-950">
            {t("Frequently Asked Questions", "अक्सर पूछे जाने वाले सवाल")}
          </h2>

          <div className="space-y-3">
            {faqs.map((faq, i) => (
              <div
                key={i}
                className="rounded-2xl border border-slate-200/70 bg-slate-50/50 p-4 transition"
              >
                <button
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  className="flex w-full items-center justify-between text-left font-bold text-xs sm:text-sm text-navy-950"
                >
                  <span>{t(faq.qEn, faq.qHi)}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-slate-400 transition-transform ${
                      openFaq === i ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {openFaq === i && (
                  <p className="mt-3 text-xs text-slate-600 leading-relaxed border-t border-slate-200/60 pt-3">
                    {t(faq.aEn, faq.aHi)}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Raise a Support Ticket */}
        <div className="rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-card space-y-4">
          <h2 className="text-xl font-bold text-navy-950">
            {t("Submit a Grievance or Ticket", "शिकायत अथवा टिकट दर्ज करें")}
          </h2>
          <p className="text-xs text-slate-500">
            {t(
              "Facing an issue with a completed booking or technician behavior? Submit details for priority manager review.",
              "किसी बुकिंग या कारीगर से असंतुष्ट होने पर विवरण दर्ज करें।"
            )}
          </p>

          <form onSubmit={handleTicketSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input placeholder={t("Booking Code (e.g. KC-89214)", "बुकिंग कोड (उदा. KC-89214)")} required />
              <Input placeholder={t("Registered Phone Number", "पंजीकृत फोन नंबर")} required />
            </div>

            <div>
              <textarea
                rows={3}
                placeholder={t("Describe the issue in detail...", "समस्या का विस्तार से विवरण दें...")}
                className="w-full rounded-2xl border border-slate-300 p-3 text-xs text-navy-950 focus:outline-none focus:ring-2 focus:ring-primary"
                required
              />
            </div>

            <Button type="submit" variant="default" size="md" className="font-bold rounded-xl gap-2">
              <Send className="h-4 w-4" />
              <span>{t("Submit Ticket", "टिकट सबमिट करें")}</span>
            </Button>

            {ticketSent && (
              <p className="text-xs text-emerald-600 font-bold flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4" />
                <span>Ticket registered! Our grievance manager will call you within 30 minutes.</span>
              </p>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
