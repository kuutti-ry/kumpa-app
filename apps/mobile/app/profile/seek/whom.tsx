import { GiveSensitiveConsent } from "@/features/identity";
import { SeekWhomScreen } from "@/features/profile";

export default function SeekWhomRoute() {
  return <SeekWhomScreen askConsent={(inForce) => <GiveSensitiveConsent inForce={inForce} />} />;
}
