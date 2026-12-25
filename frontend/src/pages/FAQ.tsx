import React, { useState } from "react";
import { ChevronDown, ChevronUp, HelpCircle } from "lucide-react";

interface FAQItem {
  question: string;
  answer: string;
}

interface FAQSection {
  title: string;
  emoji: string;
  items: FAQItem[];
}

const faqData: FAQSection[] = [
  {
    title: "For Customers",
    emoji: "🏠",
    items: [
      {
        question: "How do I book a service?",
        answer:
          "Pick a service, or add a photo of the problem and we'll suggest one. Type your ZIP code to see the pros who come to you, with their own prices. Then choose a free time and send your request. The pro accepts or declines it.",
      },
      {
        question: "Who are the \"other\" businesses nearby?",
        answer:
          "Real local businesses from Google Maps, best match first by rating, number of reviews and distance. They aren't on ServiceHub and we haven't checked them, so you can't book them here. You call them or visit their website, and ask for their price.",
      },
      {
        question: "How does the photo check work?",
        answer:
          "An AI service (Google Gemini) looks at your photo and tells you what it sees, what to do now and what the repair should cost. It's an estimate: your pro confirms the price before starting. Leave out faces and personal papers.",
      },
      {
        question: "How do I pay?",
        answer:
          "You pay your pro directly when the job is done. ServiceHub doesn't take payments or card details.",
      },
      {
        question: "Will you remind me about a visit?",
        answer:
          "Yes, in the app: look for the bell the day before and an hour before. We don't send emails or texts, so add the visit to your phone's calendar too. The button is on the visit's page once your pro accepts.",
      },
      {
        question: "Can I cancel my booking?",
        answer:
          "Yes, until your pro sets out. Open the visit from your dashboard and choose \"Cancel visit\". It's free.",
      },
      {
        question: "How do I leave a review?",
        answer:
          "When a visit is done, your dashboard asks you to rate it from 1 to 5 stars. You can add a few words. Only customers with a finished visit can review a pro.",
      },
      {
        question: "What if the pro doesn't show up?",
        answer:
          "Tell the ServiceHub assistant (the chat bubble at the bottom right when you're logged in). It files a complaint with a number, and you get a notification when our team has an answer.",
      },
    ],
  },
  {
    title: "For Providers",
    emoji: "🔧",
    items: [
      {
        question: "How do I start getting bookings?",
        answer:
          "Sign up as a pro, then finish three steps in \"My business\": turn on a service and set its price, set the hours you work, and say where you work and how far you travel. Customers in that area can then find you.",
      },
      {
        question: "Does ServiceHub check pros?",
        answer:
          "Not at the moment. We don't do background or license checks. Customers choose by your profile, your price and reviews from finished visits.",
      },
      {
        question: "How do I manage my bookings?",
        answer:
          "New requests are on your dashboard, with the customer's words and photo. You see the area and distance first, and the street address after you accept. On the day, tap \"I'm on my way\", \"Start job\" and \"Mark as done\" so the customer can follow along.",
      },
      {
        question: "When and how do I get paid?",
        answer:
          "Your customer pays you directly. ServiceHub takes no commission. \"Earned so far\" on your dashboard adds up the prices of your finished jobs.",
      },
      {
        question: "Can I take time off?",
        answer:
          "Yes. Add it under \"Time off\" in \"My business\" and customers can't book you then. If you already have bookings in that period, decline or cancel them first.",
      },
    ],
  },
  {
    title: "General",
    emoji: "💡",
    items: [
      {
        question: "What is ServiceHub?",
        answer:
          "A place to find help at home: plumbing, electrical work, cleaning and pest control. A photo tells you what a repair should cost before you book.",
      },
      {
        question: "Where does ServiceHub work?",
        answer:
          "Type your ZIP code on any service page to see who comes to you. Most profiles are around Newark and Jersey City, New Jersey. Those marked \"(demo)\" are samples: you can try booking them, but nobody will come.",
      },
      {
        question: "What happens to my information?",
        answer:
          "We only ask for what a booking needs. Your password is stored in a form that can't be read back, a pro sees your street address only after accepting your request, and we never sell your information.",
      },
      {
        question: "How do I contact support?",
        answer:
          "Log in and open the ServiceHub assistant, the chat bubble at the bottom right. It can answer questions and file a complaint for our team.",
      },
    ],
  },
];

interface FAQProps {
  userRole?: "customer" | "provider";
}

export const FAQ: React.FC<FAQProps> = ({ userRole }) => {
  const [openItems, setOpenItems] = useState<Record<string, boolean>>({});

  const visibleSections = faqData.filter((section) => {
    if (!userRole) return true;
    if (userRole === "customer") return section.title !== "For Providers";
    if (userRole === "provider") return section.title !== "For Customers";
    return true;
  });

  const toggleItem = (key: string) => {
    setOpenItems((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex flex-col min-h-[calc(100vh-100px)]">
      {/* Hero */}
      <section className="py-16 lg:py-24">
        <div className="max-w-3xl mx-auto px-4 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/60 border border-white/60 shadow-sm backdrop-blur-md mb-8">
            <HelpCircle size={14} className="text-teal-500" />
            <span className="text-xs font-bold text-slate-600 uppercase tracking-wider">
              Help Center
            </span>
          </div>
          <h1 className="text-5xl sm:text-6xl font-bold text-slate-900 tracking-tighter mb-6 leading-[0.95]">
            Frequently Asked{" "}
            <span className="text-teal-600">
              Questions
            </span>
          </h1>
          <p className="text-xl text-slate-500 font-medium leading-relaxed">
            Everything you need to know about ServiceHub. Can't find your
            answer? Ask our assistant.
          </p>
        </div>
      </section>

      {/* FAQ Sections */}
      <section className="pb-24">
        <div className="max-w-3xl mx-auto px-4 space-y-12">
          {visibleSections.map((section) => (
            <div key={section.title}>
              {/* Section heading */}
              <div className="flex items-center gap-3 mb-6">
                <span className="text-3xl">{section.emoji}</span>
                <h2 className="text-2xl font-bold text-slate-900 tracking-tight">
                  {section.title}
                </h2>
              </div>

              {/* Accordion items */}
              <div className="space-y-3">
                {section.items.map((item, index) => {
                  const key = `${section.title}-${index}`;
                  const isOpen = openItems[key] ?? false;

                  return (
                    <div
                      key={key}
                      className="glass-panel rounded-2xl overflow-hidden transition-all duration-300"
                    >
                      <button
                        onClick={() => toggleItem(key)}
                        className="w-full flex items-center justify-between px-6 py-5 text-left"
                      >
                        <span className="font-semibold text-slate-800 pr-4">
                          {item.question}
                        </span>
                        {isOpen ? (
                          <ChevronUp
                            size={18}
                            className="text-teal-600 flex-shrink-0"
                          />
                        ) : (
                          <ChevronDown
                            size={18}
                            className="text-slate-400 flex-shrink-0"
                          />
                        )}
                      </button>
                      {isOpen && (
                        <div className="px-6 pb-5 text-slate-500 leading-relaxed border-t border-slate-100/60 pt-4">
                          {item.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Footer CTA */}
      <section className="pb-24">
        <div className="max-w-3xl mx-auto px-4">
          <div className="glass-panel rounded-[2.5rem] p-10 text-center">
            <h3 className="text-2xl font-bold text-slate-900 mb-3 tracking-tight">
              Still have questions?
            </h3>
            <p className="text-slate-500 font-medium mb-6">
              Log in and open the assistant, the chat bubble at the bottom right.
              It can file a complaint for our team, too.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
