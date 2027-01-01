import { UNIVERSITIES, UNIVERSITY_ABROAD, type University } from "./guilds.ts";

/**
 * The vocational schools a person may name (#958, the maintainer, 31/12/2026 and
 * 01/01/2027), after the universities of `guilds.ts`. Every provider of
 * vocational education in Finland with a hundred students or more, less the
 * schools for special needs, since naming one may say something of a person's
 * health, the general upper secondary schools and the companies' own; whoever
 * went elsewhere has "Another vocational school".
 *
 * The one with the most students first, since the picker shows them a batch at
 * a time. The order is by the students of 2025 in each provider's vocational
 * education: Vipunen, the education administration's reporting portal, "Ammatillisen
 * koulutuksen opiskelijat ja tutkinnot" (api.vipunen.fi, resource
 * amm_opiskelijat_ja_tutkinnot_vuosi_tutkinto, read on 31/12/2026, CC BY 4.0);
 * the counts themselves are not here. The names are the schools' own, as the
 * Finnish National Agency for Education's register of organisations spells them
 * (virkailija.opintopolku.fi, read on 31/12/2026), less a company's form, and the
 * same in every language, as a guild's is. The number beside each is its code
 * in that register. An id is for good: one taken out costs whoever chose it
 * the whole answer.
 */
const LISTED = [
  { id: "voc_stadin_ao", name: "Stadin ammattiopisto" }, // 10105
  { id: "voc_tredu", name: "Tampereen seudun ammattiopisto Tredu" }, // 10001
  { id: "voc_omnia", name: "Omnia" }, // 10054
  { id: "voc_keuda", name: "Keuda" }, // 01067
  { id: "voc_osao", name: "OSAO" }, // 10110
  { id: "voc_gradia", name: "Ammattiopisto Gradia" }, // 10067
  { id: "voc_savon_ao", name: "Savon ammattiopisto" }, // 10038
  { id: "voc_salpaus", name: "Koulutuskeskus Salpaus" }, // 10053
  { id: "voc_sedu", name: "Sedu" }, // 10081
  { id: "voc_riveria", name: "Riveria" }, // 02518
  { id: "voc_taitotalo", name: "Taitotalo" }, // 01708
  { id: "voc_turun_ai", name: "Turun ammatti-instituutti" }, // 02563
  { id: "voc_winnova", name: "WinNova" }, // 10095
  { id: "voc_hyria", name: "Hyria koulutus" }, // 10091
  { id: "voc_sasky", name: "Sasky" }, // ten schools of one provider
  { id: "voc_varia", name: "Vantaan ammattiopisto Varia" }, // 02584
  { id: "voc_takk", name: "Tampereen Aikuiskoulutuskeskus" }, // 01595
  { id: "voc_careeria", name: "Careeria" }, // 10125
  { id: "voc_redu", name: "Lapin koulutuskeskus REDU" }, // 10063
  { id: "voc_sampo", name: "Saimaan ammattiopisto Sampo" }, // 10107
  { id: "voc_keski_pohjanmaan_ao", name: "Keski-Pohjanmaan ammattiopisto" }, // 10112
  { id: "voc_luksia", name: "Luksia" }, // 10012
  { id: "voc_vamia", name: "Vamia" }, // 02998
  { id: "voc_jedu", name: "Koulutuskeskus JEDU" }, // 02434
  { id: "voc_kainuun_ao", name: "Kainuun ammattiopisto" }, // 10074
  { id: "voc_lappia", name: "Ammattiopisto Lappia" }, // 10069
  { id: "voc_etela_savon_ao", name: "Etelä-Savon ammattiopisto" }, // 10068
  { id: "voc_salon_seudun_ao", name: "Salon seudun ammattiopisto" }, // 10057
  { id: "voc_sataedu", name: "Sataedu" }, // 01086
  { id: "voc_etela_kymenlaakson_ao", name: "Etelä-Kymenlaakson ammattiopisto" }, // 10052
  { id: "voc_suomen_diakoniaopisto", name: "Suomen Diakoniaopisto" }, // 01294
  { id: "voc_tavastia", name: "Ammattiopisto Tavastia" }, // 10032
  { id: "voc_raseko", name: "Rasekon ammattiopisto" }, // 01094
  { id: "voc_eduko", name: "Kouvolan Ammattiopisto Eduko" }, // 10127
  { id: "voc_business_college_helsinki", name: "Business College Helsinki" }, // 10086
  { id: "voc_tyotehoseura", name: "Työtehoseura" }, // 10078
  { id: "voc_novida", name: "Novida" }, // 10117
  { id: "voc_step", name: "STEP-ammattiopisto" }, // 10029
  { id: "voc_axxell", name: "Axxell" }, // 10073
  { id: "voc_samiedu", name: "Ammattiopisto Samiedu" }, // 10045
  { id: "voc_yla_savon_ao", name: "Ylä-Savon ammattiopisto" }, // 02997
  { id: "voc_yrkesakademin", name: "Yrkesakademin i Österbotten" }, // 10075
  { id: "voc_pohjoisen_keski_suomen_ao", name: "Pohjoisen Keski-Suomen ammattiopisto" }, // 02490
  { id: "voc_forssan_ai", name: "Forssan ammatti-instituutti" }, // 02359
  { id: "voc_perho", name: "Perho Liiketalousopisto" }, // 10120
  { id: "voc_turun_akk", name: "Turun Aikuiskoulutuskeskus" }, // 01707
  { id: "voc_suomen_yrittajaopisto", name: "Suomen Yrittäjäopisto" }, // 01292
  { id: "voc_brahe", name: "Koulutuskeskus Brahe" }, // 01810
  { id: "voc_optima", name: "Optima" }, // 10082
  { id: "voc_prakticum", name: "Yrkesinstitutet Prakticum" }, // 10016
  { id: "voc_livia", name: "Ammattiopisto Livia" }, // 02325
  { id: "voc_valkeakosken_ao", name: "Valkeakosken ammattiopisto" }, // 10087
  { id: "voc_mercuria", name: "Mercuria kauppaoppilaitos" }, // 01219
  { id: "voc_hameen_ai", name: "Hämeen ammatti-instituutti" }, // 02581
  { id: "voc_vuoksi", name: "Vuoksi" }, // 02442
  { id: "voc_jarviseudun_ai", name: "Järviseudun ammatti-instituutti" }, // 10028
  { id: "voc_ahlmanedu", name: "AhlmanEdu" }, // 01450
  { id: "voc_sykli", name: "Suomen ympäristöopisto SYKLI" }, // 10025
  { id: "voc_kolmen_kampuksen_urheiluopisto", name: "Kolmen kampuksen urheiluopisto" }, // 10129
  { id: "voc_tao", name: "TAO, Turun Ammattiopistosäätiö" }, // 01168
  { id: "voc_psk", name: "PSK-Aikuisopisto" }, // 02565
  { id: "voc_ypajan_hevosopisto", name: "Ypäjän Hevosopisto" }, // 02329
  { id: "voc_helsingin_maalariammattikoulu", name: "Helsingin Maalariammattikoulu" }, // 01164
  { id: "voc_harju", name: "Harjun oppimiskeskus" }, // 01455
  { id: "voc_oulun_palvelualan_opisto", name: "Oulun Palvelualan Opisto" }, // 01399
  { id: "voc_raahen_porvari_ja_kauppakoulu", name: "Raahen Porvari- ja Kauppakoulu" }, // 01255
  { id: "voc_ingmanedu", name: "Ingmanedu Kulttuurialan ammattiopisto" }, // 01829
  { id: "voc_jollas", name: "Jollas Opisto" }, // 01428
  { id: "voc_sakk", name: "Saamelaisalueen koulutuskeskus" }, // 01772
  { id: "voc_kelloseppakoulu", name: "Kelloseppäkoulu" }, // 01165
  { id: "voc_ksak", name: "KSAK" }, // 01585
  { id: "voc_kuopion_palvelualan_opisto", name: "Palvelualan Opisto Kuopio" }, // 01394
  { id: "voc_jyvaskylan_palvelualan_opisto", name: "Jyväskylän palvelualan opisto" }, // 01391
  { id: "voc_traffica", name: "Traffica" }, // 10123
] as const;
export type VocationalSchool = (typeof LISTED)[number]["id"];
export const VOCATIONAL_SCHOOLS = LISTED.map(({ id }) => id) as [
  VocationalSchool,
  ...VocationalSchool[],
];

/** A vocational school outside the list. It names none, so two people's are never marked as shared. */
export const OTHER_VOCATIONAL_SCHOOL = "voc_other";

/** Every school a person may name: one answer, several schools (#677, #958). */
export type School = University | VocationalSchool | typeof OTHER_VOCATIONAL_SCHOOL;
export const SCHOOLS = [
  ...UNIVERSITIES,
  ...VOCATIONAL_SCHOOLS,
  OTHER_VOCATIONAL_SCHOOL,
] as const satisfies readonly School[];

const NAME_OF: ReadonlyMap<School, string> = new Map(LISTED.map(({ id, name }) => [id, name]));

/** A vocational school's own name; null for the rest, which the catalogues name (`profile.option.university.<school>`). */
export const schoolName = (school: School): string | null => NAME_OF.get(school) ?? null;

/** Whether a school is one of a kind nobody can tell apart: two people who both chose it need not know the same one. */
export const isUnnamedSchool = (school: School): boolean =>
  school === UNIVERSITY_ABROAD || school === OTHER_VOCATIONAL_SCHOOL;

/** The universities among the schools that give a degree, the biggest first; the rest of them are universities of applied sciences. */
const SCIENCE_UNIVERSITIES: readonly University[] = [
  "helsinki",
  "tuni",
  "aalto",
  "utu",
  "uef",
  "jyu",
  "oulu",
  "lut",
  "uwasa",
  "abo",
  "ulapland",
  "hanken",
  "uniarts",
];
const APPLIED_UNIVERSITIES = UNIVERSITIES.filter(
  (school) => school !== UNIVERSITY_ABROAD && !SCIENCE_UNIVERSITIES.includes(school),
);
const VOCATIONAL: readonly School[] = [...VOCATIONAL_SCHOOLS, OTHER_VOCATIONAL_SCHOOL];

/** The levels of education, lowest first (the maintainer, 26/12/2026, #863): the registry's `education`. */
export const EDUCATION_LEVELS = [
  "peruskoulu",
  "toinen_aste",
  "kandi",
  "maisteri",
  "tohtori",
] as const;
export type EducationLevel = (typeof EDUCATION_LEVELS)[number];

/** The schools as the picker has them: those a level of education leads to, and the rest, folded away under them. */
export type SchoolChoice = { first: readonly School[]; others: readonly School[] };

const CHOICES: Readonly<Record<EducationLevel, SchoolChoice | null>> = {
  // Nobody is asked which comprehensive school they went to.
  peruskoulu: null,
  toinen_aste: { first: VOCATIONAL, others: UNIVERSITIES },
  kandi: { first: UNIVERSITIES, others: VOCATIONAL },
  maisteri: { first: UNIVERSITIES, others: VOCATIONAL },
  // A university of applied sciences gives no doctorate.
  tohtori: {
    first: [...SCIENCE_UNIVERSITIES, UNIVERSITY_ABROAD],
    others: [...APPLIED_UNIVERSITIES, ...VOCATIONAL],
  },
};

/**
 * Which schools to offer after an answer on education (#958; the maintainer,
 * 31/12/2026): those that give the level first. Null where the school is not
 * asked: after comprehensive school, and before there is a level.
 */
export const schoolsFor = (level: EducationLevel | undefined): SchoolChoice | null =>
  level === undefined ? null : CHOICES[level];
