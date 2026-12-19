import {
  type LucideIcon,
  House,
  MessagesSquare,
  Database,
  Layers3,
  ChartColumnIncreasing,
  Info,
  Mail,
  CircleHelp,
} from "lucide-react";
export type NavItem = {
  title: string;
  icon: LucideIcon;
  href?: string;
  future?: boolean;
};
export const primaryLinks: NavItem[] = [
  { title: "صفحه اصلی", icon: House, href: "/" },
  { title: "گفتگو با مدل‌ها", icon: MessagesSquare, href: "/chat" },
  { title: "مدل‌های زبانی پزشکی", icon: Layers3, href: "/medical-models" },
  { title: "داده‌های بنچمارک", icon: Database, future: true },
  { title: "ارزیابی و مقایسه", icon: ChartColumnIncreasing, future: true },
];
export const informationLinks: NavItem[] = [
  { title: "راهنما", icon: CircleHelp },
  { title: "درباره ما", icon: Info },
  { title: "تماس با ما", icon: Mail },
];

export const navigation = [...primaryLinks, ...informationLinks];
