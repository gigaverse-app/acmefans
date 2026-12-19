export interface CelebrityReview {
  author: string;
  rating: number;
  text: string;
  date: string;
}

export interface SeedCelebrity {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  category: string;
  bio: string;
  avatarUrl: string;
  accentColor: string;
  location: string;
  rating: string;
  reviewCount: number;
  sessionDurationMinutes: number;
  priceCents: number;
  isLiveNow: boolean;
  featured: boolean;
  topics: string[];
  reviews: CelebrityReview[];
  handleSuffix: string;
}

export const PROMO_COUPON_CODE = "ACMEFREE";

export const SEED_CELEBRITIES: SeedCelebrity[] = [
  {
    id: "celeb_elena_vance",
    slug: "elena-vance",
    name: "Elena Vance",
    tagline: "Grammy-nominated indie pop singer & songwriter",
    category: "Music",
    bio: "Three-time chart-topping vocalist and producer. Hop on a private 1:1 video call to talk songwriting, hear an acoustic snippet from the upcoming album, or get direct feedback on your own demo.",
    avatarUrl: "/avatars/elena.svg",
    accentColor: "#e11d48",
    location: "Los Angeles, CA",
    rating: "4.98",
    reviewCount: 142,
    sessionDurationMinutes: 15,
    priceCents: 15000,
    isLiveNow: true,
    featured: true,
    handleSuffix: "elena_vance",
    topics: [
      "Live acoustic verse & fan hang",
      "Songwriting & vocal arrangement feedback",
      "Behind-the-scenes stories from the Midnight Tour",
    ],
    reviews: [
      {
        author: "Hannah R.",
        rating: 5,
        text: "Elena listened to my chorus and sang a harmony right on the spot. Best 15 minutes of my year.",
        date: "2 days ago",
      },
      {
        author: "Mateo G.",
        rating: 5,
        text: "So warm and genuine. Zero awkwardness — felt like catching up with an old friend.",
        date: "1 week ago",
      },
    ],
  },
  {
    id: "celeb_marcus_sterling",
    slug: "marcus-sterling",
    name: "Marcus Sterling",
    tagline: "2x Pro Basketball Champion & All-Star Point Guard",
    category: "Sports",
    bio: "14 seasons at the highest level, two championship rings, and now mentoring athletes and superfans 1-on-1. Let's break down game tape, talk clutch mindset, or swap playoff stories.",
    avatarUrl: "/avatars/marcus.svg",
    accentColor: "#ea580c",
    location: "Miami, FL",
    rating: "4.96",
    reviewCount: 98,
    sessionDurationMinutes: 20,
    priceCents: 25000,
    isLiveNow: false,
    featured: true,
    handleSuffix: "marcus_sterling",
    topics: [
      "1:1 highlight reel & guard footwork review",
      "Game-day mental preparation & leadership",
      "Inside the locker room during Finals Game 7",
    ],
    reviews: [
      {
        author: "Devon T.",
        rating: 5,
        text: "Booked this for my brother's birthday and Marcus spent extra time breaking down his jump shot.",
        date: "4 days ago",
      },
    ],
  },
  {
    id: "celeb_kenji_sato",
    slug: "kenji-sato",
    name: "Chef Kenji Sato",
    tagline: "Michelin-starred chef & host of Broth & Fire",
    category: "Culinary",
    bio: "Founder of Kumo Tokyo & NYC. Bring your camera into your kitchen for a private 1:1 session — we'll fix your ramen tare, plan a dinner party menu, or geek out over Japanese knives.",
    avatarUrl: "/avatars/kenji.svg",
    accentColor: "#0f766e",
    location: "New York, NY",
    rating: "4.99",
    reviewCount: 211,
    sessionDurationMinutes: 20,
    priceCents: 12000,
    isLiveNow: true,
    featured: true,
    handleSuffix: "kenji_sato",
    topics: [
      "Live kitchen consult & seasoning troubleshooting",
      "Dinner party menu design from scratch",
      "Ramen broth & dashi secrets",
    ],
    reviews: [
      {
        author: "Chloe W.",
        rating: 5,
        text: "He looked at my pantry over video and designed an unforgettable 4-course anniversary dinner.",
        date: "3 days ago",
      },
    ],
  },
  {
    id: "celeb_soraia_mendes",
    slug: "soraia-mendes",
    name: "Soraia Mendes",
    tagline: "Lead actress in Starfall & award-winning voice artist",
    category: "Film & TV",
    bio: "Best known as Commander Veyra in Starfall and dozens of animated favorites. Join me live 1:1 for a fan Q&A, audition tape notes, or a custom character voice greeting live on video.",
    avatarUrl: "/avatars/soraia.svg",
    accentColor: "#7c3aed",
    location: "London, UK",
    rating: "5.00",
    reviewCount: 164,
    sessionDurationMinutes: 15,
    priceCents: 19500,
    isLiveNow: false,
    featured: true,
    handleSuffix: "soraia_mendes",
    topics: [
      "Starfall Season 3 fan Q&A",
      "Voice acting & self-tape audition coaching",
      "Live character voice moments",
    ],
    reviews: [
      {
        author: "Liam K.",
        rating: 5,
        text: "Hearing Commander Veyra say hello directly to me made my jaw drop. Incredible experience.",
        date: "5 days ago",
      },
    ],
  },
  {
    id: "celeb_devon_brooks",
    slug: "devon-brooks",
    name: "Devon Brooks",
    tagline: "Stand-up comedian & former late-night head writer",
    category: "Comedy",
    bio: "Two Netflix specials, 900+ episodes of late-night TV, and zero filter. Book a 1:1 to punch up your best man speech, test stand-up bits, or just roast your group chat live.",
    avatarUrl: "/avatars/devon.svg",
    accentColor: "#ca8a04",
    location: "Chicago, IL",
    rating: "4.95",
    reviewCount: 87,
    sessionDurationMinutes: 15,
    priceCents: 9500,
    isLiveNow: false,
    featured: false,
    handleSuffix: "devon_brooks",
    topics: [
      "Wedding toast & keynote speech punch-up",
      "Stand-up set feedback & taglines",
      "Late-night writers' room stories",
    ],
    reviews: [
      {
        author: "Samira P.",
        rating: 5,
        text: "Gave me three killer jokes for my sister's wedding toast in ten minutes flat.",
        date: "1 week ago",
      },
    ],
  },
  {
    id: "celeb_priya_nair",
    slug: "priya-nair",
    name: "Priya Nair",
    tagline: "Championship motorsport race strategist & broadcaster",
    category: "Motorsport",
    bio: "Ten years on the pit wall calling tire strategies across Monaco, Silverstone, and Suzuka. Book a 1:1 session for race telemetry breakdowns, motorsport career advice, or Grand Prix previews.",
    avatarUrl: "/avatars/priya.svg",
    accentColor: "#2563eb",
    location: "Silverstone, UK",
    rating: "4.97",
    reviewCount: 63,
    sessionDurationMinutes: 20,
    priceCents: 22000,
    isLiveNow: false,
    featured: false,
    handleSuffix: "priya_nair",
    topics: [
      "Last weekend's pit-wall strategy breakdown",
      "Breaking into motorsport engineering",
      "Sim-racing telemetry & pace coaching",
    ],
    reviews: [
      {
        author: "Noah B.",
        rating: 5,
        text: "Explained undercuts and safety-car windows better than any broadcast I have ever watched.",
        date: "6 days ago",
      },
    ],
  },
];

export function communityHandleFor(suffix: string): string {
  const prefix = (process.env.TAPIN_COMMUNITY_PREFIX || "acmefans").replace(/[^A-Za-z0-9_]/g, "");
  const clean = suffix.replace(/[^A-Za-z0-9_]/g, "");
  return `${prefix}_${clean}`.slice(0, 40);
}

export function buildUpcomingSlots(celeb: SeedCelebrity): Array<{
  id: string;
  celebrityId: string;
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  priceCents: number;
  status: string;
}> {
  const now = new Date();
  const offsetsHours = celeb.isLiveNow ? [1, 26, 52] : [4, 28, 74];
  const labels = [
    `1:1 Live Session with ${celeb.name}`,
    `Private 1:1 Meet & Greet — ${celeb.name}`,
    `1:1 Deep Dive with ${celeb.name}`,
  ];

  return offsetsHours.map((hoursAhead, idx) => {
    const start = new Date(now.getTime() + hoursAhead * 60 * 60 * 1000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + celeb.sessionDurationMinutes * 60 * 1000);
    return {
      id: `slot_${celeb.slug}_${idx + 1}`,
      celebrityId: celeb.id,
      title: labels[idx],
      description: `${celeb.sessionDurationMinutes}-minute private 1:1 live video session with ${celeb.name}.`,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      timezone: "America/New_York",
      priceCents: celeb.priceCents,
      status: "open",
    };
  });
}
