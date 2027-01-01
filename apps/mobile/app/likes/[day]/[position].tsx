import { useLocalSearchParams } from "expo-router";
import { LikedCardScreen } from "@/features/matching";

/** The card of somebody the person liked, by the like's own day and place. */
export default function LikedCardRoute() {
  const { day, position } = useLocalSearchParams<{ day: string; position: string }>();
  return <LikedCardScreen day={day} position={Number(position)} />;
}
