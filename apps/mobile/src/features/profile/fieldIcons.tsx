import type { DealBreakerField, HobbyGroup } from "@kuutti/schema";
import type { LucideIcon } from "lucide-react-native";
import Baby from "lucide-react-native/icons/baby";
import Beer from "lucide-react-native/icons/beer";
import BookOpen from "lucide-react-native/icons/book-open";
import Briefcase from "lucide-react-native/icons/briefcase";
import Cigarette from "lucide-react-native/icons/cigarette";
import Compass from "lucide-react-native/icons/compass";
import Cpu from "lucide-react-native/icons/cpu";
import Dice5 from "lucide-react-native/icons/dice-5";
import Drama from "lucide-react-native/icons/drama";
import Dumbbell from "lucide-react-native/icons/dumbbell";
import EyeOff from "lucide-react-native/icons/eye-off";
import GraduationCap from "lucide-react-native/icons/graduation-cap";
import HeartHandshake from "lucide-react-native/icons/heart-handshake";
import House from "lucide-react-native/icons/house";
import IdCard from "lucide-react-native/icons/id-card";
import Languages from "lucide-react-native/icons/languages";
import Leaf from "lucide-react-native/icons/leaf";
import MapPin from "lucide-react-native/icons/map-pin";
import MoonStar from "lucide-react-native/icons/moon-star";
import Palette from "lucide-react-native/icons/palette";
import PawPrint from "lucide-react-native/icons/paw-print";
import Pill from "lucide-react-native/icons/pill";
import Plane from "lucide-react-native/icons/plane";
import Rabbit from "lucide-react-native/icons/rabbit";
import Ruler from "lucide-react-native/icons/ruler";
import Shapes from "lucide-react-native/icons/shapes";
import Sprout from "lucide-react-native/icons/sprout";
import Trees from "lucide-react-native/icons/trees";
import University from "lucide-react-native/icons/university";
import User from "lucide-react-native/icons/user";
import Users from "lucide-react-native/icons/users";
import UsersRound from "lucide-react-native/icons/users-round";
import Utensils from "lucide-react-native/icons/utensils";
import Volleyball from "lucide-react-native/icons/volleyball";
import Vote from "lucide-react-native/icons/vote";
import { Ellipse, Path } from "react-native-svg";
import { drawn } from "@/components/ui/icon";

/** A round tin of snus, lid and rim, seen from a little above. */
const SnusCan = drawn(
  "SnusCan",
  <>
    <Ellipse cx="12" cy="9" rx="9" ry="3" />
    <Path d="M3 9v6c0 1.66 4.03 3 9 3s9-1.34 9-3V9" />
    <Path d="M3 11.5c0 1.66 4.03 3 9 3s9-1.34 9-3" />
  </>,
);

/**
 * One icon for each field of the registry (#239), before its row among the
 * deal-breakers and on the card's chips: a beer for drinking, a cigarette for
 * smoking, a tin for snus. A question's own label has none, as the designers'
 * wireframe draws it. Placeholders until the designer draws the set;
 * decorative, so the words alone name the field. A religion has none on a card
 * nor on its options (the maintainer, 27/12/2026), and folded hands in its row
 * among the deal-breakers, where every row has one (01/01/2027); the name of a
 * university abroad and a typed hobby none, since a card shows them as the
 * school and the hobby they name. The distance
 * among the deal-breakers has one, being no field of the registry (ADR-061 §7).
 */
export const FIELD_ICONS: Readonly<Record<DealBreakerField, LucideIcon | null>> = {
  intent: Compass,
  identityLabel: User,
  monogamy: HeartHandshake,
  hasKids: Baby,
  wantsKids: Sprout,
  smoking: Cigarette,
  nicotine: SnusCan,
  languages: Languages,
  education: GraduationCap,
  drinking: Beer,
  drugsAttitude: Pill,
  hobbies: Shapes,
  hobbyOther: null,
  height: Ruler,
  exercise: Dumbbell,
  pets: PawPrint,
  status: Briefcase,
  field: BookOpen,
  hideFromField: EyeOff,
  occupationTitle: IdCard,
  university: University,
  universityAbroad: null,
  guild: UsersRound,
  politics: Vote,
  religion: null,
  zodiac: MoonStar,
  distance: MapPin,
};

/** One icon for each group of hobbies (#239), before its heading in the picker; placeholders like the fields'. */
export const HOBBY_GROUP_ICONS: Readonly<Record<HobbyGroup, LucideIcon>> = {
  outdoors: Trees,
  sports: Volleyball,
  creative: Palette,
  food: Utensils,
  culture: Drama,
  games: Dice5,
  home: House,
  travel: Plane,
  animals: Rabbit,
  tech: Cpu,
  social: Users,
  wellbeing: Leaf,
};
