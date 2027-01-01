import type { Gender, ProfileUpdate } from "@kuutti/schema";
import { DEMO_PERSONAS, type DemoPersona } from "./personas.ts";

/**
 * What the twenty-three personas with a story have done before the demo begins
 * (#73, ADR-014 §12). The ages follow the codes of Telia's test persons
 * (#140), and each age window holds its persona's own age (a test says so).
 * Data only: `pnpm demo:reset` gives a persona its history by logging it in
 * at the mock bank and sending these answers through the API's own routes,
 * as the app would, so every rule that holds for a person holds for a
 * persona. What no route can do (an older wording of the terms, a
 * ban) is named in `afterwards` and done in the database.
 *
 * Every working test user of the bed but Aino is a member with a whole profile
 * (#560, the maintainer, 21/11/2026): whoever types one on staging finds a
 * person to be, not a state to look at. The states live on people of the mock
 * bank alone (Otto, Reijo, Marjatta, Aune).
 *
 * Kids, kids in the future and smoking are steps of onboarding (#958), so every
 * story with a profile answers them, but for six whose silence a flow needs:
 * Noa on all three, and Iida, Henna, Katja, Minna and Riikka on smoking.
 *
 * The three newcomers and the four ages have no history: they begin as people
 * Kuutti has never seen. Aino, Nordea's `DEMOUSER2`, is the newcomer of the
 * bed (the maintainer, 20/12/2026): a member with a story until then, she has
 * none, so that the way in can be walked on staging, and every reset forgets
 * whoever walked it.
 */
export type PersonaHistory = {
  key: string;
  /** The language the consents were shown in. */
  locale: "fi" | "sv" | "en";
  /** Null: registered at the bank and gone before the first step. */
  onboarding: {
    gender: Gender;
    seeks: Gender[];
    ageWindow: { min: number; max: number };
    /** The postal code the persona types (ADR-061 §1): what is kept of it is the API's to say, as for anybody. */
    home: string;
  } | null;
  profile: ProfileUpdate | null;
  /** How many of the persona's own pictures the loader uploads and approves (#142): the release has that many of them. */
  photos: number;
  /** Pictures the check is meant to refuse, uploaded for this persona and left to the queue (#142). */
  negatives?: readonly string[];
  /** Of the faces, how many (the last ones) wait for a moderator where no check decides; none by default. */
  facesInReview?: number;
  afterwards: "nothing" | "older_terms" | "banned" | "deleted";
};

/** The version an older wording of the terms is given: none the catalogue has ever had. */
export const OLDER_TERMS_VERSION = "2026-01-demo-older";

export const PERSONA_HISTORIES: readonly PersonaHistory[] = [
  {
    key: "sanna",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      // Ten years either way, for Sanna, Noa and Kerttu (#560), so that the cast's ages vary.
      ageWindow: { min: 39, max: 59 },
      home: "02100",
    },
    profile: {
      displayName: "Sanna",
      // Room left for what profile-contact-details.yaml types into it.
      bio: "Arkkitehti, joka piirtää työkseen taloja ja vapaa-ajalla lintuja. Viikonloppuisin minut löytää Nuuksiosta termospullon kanssa, kiikari kaulassa ja reppu täynnä eväitä. Talvella uin avannossa, keväällä lasken kurkia Viikin pelloilla ja syksyllä haen kantarellit tutuista paikoista. Etsin jotakuta, joka jaksaa kävellä perille asti.",
      fields: {
        languages: ["fi", "en", "sv"],
        intent: "long_term",
        monogamy: "monogamous",
        hasKids: "no",
        wantsKids: "want",
        smoking: "never",
        drinking: "few_times_a_month",
        education: "maisteri",
        status: ["at_work"],
        field: ["arts"],
        occupationTitle: "Arkkitehti",
        // The school and the guild of #677 on one persona, and a school alone
        // on another (Noa), so the demo can show both.
        university: ["aalto"],
        guild: ["aalto_arkkitehtikilta"],
        hobbies: ["hiking", "birdwatching", "swimming"],
        height: 171,
      },
      prompts: [
        { key: "sunday", answer: "Aamu-uinti, sitten pitkä aamiainen ja sanomalehti." },
        { key: "teach_me", answer: "Opeta minut tunnistamaan sienet. Tunnen vain kantarellin." },
        { key: "forest", answer: "Kantarelleja. Löydän lähinnä muiden jälkiä." },
      ],
    },
    photos: 5,
    afterwards: "nothing",
  },
  // The members to explore (#560). Onni is in no pair's pool and not in Iida's
  // cast's (a test says so: he seeks nobody as old as Elina). The younger half
  // of the cast (cast.ts) is his, and a newcomer's: Aino, who was the other
  // member of his years until 20/12/2026, has no story any more. His pictures
  // are of the camera roll the release always had of him.
  {
    key: "onni",
    locale: "en",
    onboarding: {
      gender: "man",
      seeks: ["woman"],
      ageWindow: { min: 22, max: 36 },
      home: "00510",
    },
    profile: {
      displayName: "Onni",
      bio: "Sound engineer who plays disc golf badly and the guitar slightly better. Summers by a lake, winters in a rehearsal room. At work I mix bands in small clubs and record the odd audiobook, so I have heard every way a person can clear their throat. At home I collect old cassette players and fix them for friends. Calm, a bit nerdy about sound and always up for a concert. Looking for somebody who says yes to a swim after the sauna.",
      fields: {
        languages: ["fi", "en"],
        intent: "open_to_either",
        monogamy: "monogamous",
        hasKids: "no",
        wantsKids: "not_sure",
        smoking: "never",
        nicotine: ["none"],
        drinking: "few_times_a_month",
        drugsAttitude: "not_for_me",
        education: "kandi",
        status: ["at_work"],
        field: ["tech", "arts", "media"],
        occupationTitle: "Sound engineer",
        hobbies: ["making_music", "swimming", "sauna", "concerts", "electronics", "other"],
        hobbyOther: "Disc golf",
        exercise: "two_or_three_times_a_week",
        pets: ["none"],
        height: 181,
        zodiac: "leo",
      },
      // His card says his education, which starts off everybody's (`STARTS_OFF_CARD`).
      hiddenFields: [],
      educationBox: true,
      prompts: [
        {
          key: "first_date",
          answer: "Disc golf, and the loser buys the ice cream. I usually buy.",
        },
        { key: "teach_me", answer: "Teach me to cook something that is not pasta." },
        {
          key: "proud_of",
          answer:
            "A recording of a frozen lake cracking at night. It is the best sound I own, and I will play it to anyone who asks.",
        },
        { key: "first_snow", answer: "I stop the car and record the silence." },
        { key: "headphones", answer: "Frogs. Recorded in May, and I am still not bored." },
        { key: "train_ride", answer: "I listen to the rails and pretend it is work." },
      ],
    },
    // Four of the eight: the age window's flow uploads 6 and 7 as Siiri.
    photos: 4,
    afterwards: "nothing",
  },
  {
    key: "noa",
    locale: "en",
    onboarding: {
      gender: "non_binary",
      seeks: ["woman", "man", "non_binary"],
      ageWindow: { min: 33, max: 53 },
      home: "02150",
    },
    profile: {
      displayName: "Noa",
      bio: "Doctoral student by day, bouldering by night. I cook one dish very well and I am working on a second. Tell me what you are reading.",
      // Silent on kids and smoking: a filter on what one has not answered says to
      // share it first, which the flow deal-breakers-own-answer.yaml reads.
      fields: {
        languages: ["en", "fi"],
        intent: "open_to_either",
        education: "maisteri",
        status: ["student", "at_work"],
        field: ["science"],
        // The setting of ADR-019 §5 on one persona, so the demo can show it.
        hideFromField: true,
        occupationTitle: "Doctoral researcher",
        university: ["aalto"],
        hobbies: ["climbing", "cooking", "reading"],
        height: 174,
      },
      prompts: [
        { key: "hidden_talent", answer: "I can name a tree by its bark." },
        { key: "rabbit_hole", answer: "How mushrooms talk to each other, for an entire Sunday." },
        {
          key: "ordinary_tuesday",
          answer: "The lab, the climbing wall and the one dish I cook well.",
        },
      ],
    },
    photos: 2,
    // The second face waits for a moderator: one approved photo is short of
    // the two a profile needs (#56), so the home card and the profile wait.
    facesInReview: 1,
    // Four more pictures for the check (#142): no face, text and several
    // people are not accepted and Noa is told why, with no moderator asked;
    // the one whose EXIF location the pipeline strips is a face and is
    // approved (ADR-006 §2, #206, #253). Locally the check queues
    // everything (§4): all of them wait for a person.
    negatives: ["no-face", "several-people", "text", "exif-location"],
    afterwards: "nothing",
  },
  {
    key: "kerttu",
    locale: "sv",
    onboarding: {
      gender: "woman",
      seeks: ["woman", "man"],
      ageWindow: { min: 36, max: 56 },
      home: "10210",
    },
    profile: {
      displayName: "Kerttu",
      bio: null,
      fields: {
        languages: ["sv", "fi"],
        intent: "long_term",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        hobbies: ["reading", "coffee", "forest_walks"],
        education: "toinen_aste",
        height: 166,
      },
      prompts: [
        { key: "three_things", answer: "Havet, en bra bok och nybryggt kaffe." },
        { key: "first_date", answer: "En promenad längs stranden, oavsett väder." },
        { key: "rainy_day", answer: "I fåtöljen vid fönstret, med stickningen." },
      ],
    },
    photos: 4,
    afterwards: "older_terms",
  },
  // Tapio and Ilona (#560): in each other's pool and in Sanna's, Tapio in
  // Kerttu's until he is older than her window, and neither in a pair's: he
  // is older than Elina seeks and she older than Antti and Jussi seek.
  {
    key: "tapio",
    locale: "fi",
    onboarding: {
      gender: "man",
      seeks: ["woman"],
      ageWindow: { min: 42, max: 62 },
      home: "33100",
    },
    profile: {
      displayName: "Tapio",
      bio: "Koneistaja Tampereelta. Kesät kuluvat mökillä ja talvet pilkillä, ja halkopino on aina suorassa. Työssä mitataan millin tuhannesosia, joten vapaalla en kanna kelloa. Lapset ovat jo omillaan, ja viikonloppuisin korjaan mökkiä tai koen naapurin kanssa verkkoja Näsijärvellä. Keitän hyvän kalakeiton ja kahvit pannulla. Sauna lämpiää, kun sanot milloin.",
      fields: {
        languages: ["fi"],
        intent: "long_term",
        monogamy: "monogamous",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        nicotine: ["none"],
        drinking: "few_times_a_month",
        drugsAttitude: "not_for_me",
        education: "toinen_aste",
        university: ["voc_tredu"],
        status: ["at_work"],
        field: ["trades"],
        occupationTitle: "Koneistaja",
        hobbies: ["fishing", "cottage", "sauna", "diy", "cooking"],
        exercise: "two_or_three_times_a_week",
        pets: ["none"],
        height: 178,
      },
      prompts: [
        { key: "sunday", answer: "Aamulla pilkille, illalla saunaan. Välissä päiväunet." },
        {
          key: "proud_of",
          answer: "Rakensin mökin saunan itse. Ovi narisee vähän, mutta lämpö pysyy.",
        },
        {
          key: "first_date",
          answer:
            "Kahvit ja munkit Pyynikin näkötornilla, sitten kävely harjulla. Jos juttu luistaa, lähdetään pilkille.",
        },
      ],
    },
    photos: 3,
    afterwards: "nothing",
  },
  {
    key: "ilona",
    locale: "sv",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 44, max: 66 },
      home: "00550",
    },
    profile: {
      displayName: "Ilona",
      bio: "Översättare som odlar för många tomater på kolonilotten och cyklar längs havet så fort isen har gått. Jag söker någon som tål torr humor och hjälper till med skörden.",
      fields: {
        languages: ["sv", "fi", "en", "de"],
        intent: "long_term",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        drinking: "few_times_a_month",
        education: "maisteri",
        status: ["at_work"],
        field: ["arts"],
        occupationTitle: "Översättare",
        hobbies: ["gardening", "cycling", "reading", "cinema"],
        pets: ["cat"],
        height: 164,
      },
      prompts: [
        {
          key: "unpopular_opinion",
          answer: "Tomater ska ätas varma från plantan, aldrig ur kylskåpet.",
        },
        { key: "ask_me", answer: "Fråga mig om boken jag översätter just nu." },
        { key: "odd_habit", answer: "Jag läser alltid sista sidan först." },
      ],
    },
    photos: 3,
    afterwards: "nothing",
  },
  // Helmi (#560): onboarded, and still without photos, since the release has
  // no face of her yet; her profile says what it lacks. Her municipality,
  // Pukkila, is too small to keep, so the nearest large enough is kept;
  // Kerttu's area is too small and her municipality is not. With these two a
  // persona shows every way a home is kept (ADR-061 §2).
  {
    key: "helmi",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 80, max: 99 },
      home: "07560",
    },
    profile: {
      displayName: "Helmi",
      bio: null,
      fields: {
        intent: "long_term",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        languages: ["fi"],
        education: "peruskoulu",
        height: 160,
      },
      prompts: [
        { key: "midsummer", answer: "Juhannussauna ja uudet perunat, aina samalla mökillä." },
        { key: "advice", answer: "Älä mene nukkumaan vihaisena. Keitä ensin kahvit." },
        { key: "made_by_hand", answer: "Villasukat. Niitä on nyt yli kolmesataa paria." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  // The states the flows need (#560), on people of the mock bank alone, each
  // where a test user of the bed was until 21/11/2026: Otto never onboarded
  // (Onni), Reijo banned (Tapio), Marjatta deleted (Ilona), and Aune, the
  // break's flow's (#170, ADR-022; Helmi): onboarded and active, no photos, so
  // the flow finds her signed in and leaves her so; nothing another flow reads.
  { key: "otto", locale: "fi", onboarding: null, profile: null, photos: 0, afterwards: "nothing" },
  {
    key: "reijo",
    locale: "fi",
    onboarding: {
      gender: "man",
      seeks: ["woman"],
      ageWindow: { min: 48, max: 62 },
      home: "70100",
    },
    profile: null,
    photos: 0,
    afterwards: "banned",
  },
  {
    key: "marjatta",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 48, max: 64 },
      home: "20100",
    },
    profile: {
      displayName: "Marjatta",
      bio: "Kokeilin, katsoin ja lähdin. Ehkä palaan.",
      fields: {},
      prompts: [],
    },
    photos: 0,
    afterwards: "deleted",
  },
  {
    key: "aune",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 75, max: 99 },
      home: "15100",
    },
    profile: {
      displayName: "Aune",
      bio: null,
      fields: {
        intent: "long_term",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        languages: ["fi", "sv"],
        education: "toinen_aste",
        height: 163,
      },
      prompts: [
        { key: "houseplants", answer: "Kukkivat, kun puhun niille aamuisin." },
        { key: "train_ride", answer: "Ratkon ristikkoa ja vahdin eväitä." },
        { key: "write_if", answer: "Sinäkin tanssit mieluummin kuin istut." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  // The chat's pair (#348): in each other's pool both ways, and Antti in
  // Sanna's, so the conversations of conversations.ts are matches the filters
  // allow (a test says so). No photos: the release has no faces of them.
  {
    key: "antti",
    locale: "fi",
    onboarding: {
      gender: "man",
      seeks: ["woman", "man"],
      ageWindow: { min: 40, max: 55 },
      home: "01300",
    },
    profile: {
      displayName: "Antti",
      bio: "Kirjastonhoitaja, joka leipoo sunnuntaisin liikaa pullaa ja vie ylimääräiset naapureille. Metsässä kävelen hitaasti ja pysähdyn joka sienen kohdalla.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "not_sure",
        smoking: "never",
        hobbies: ["baking", "forest_walks", "board_games"],
        education: "maisteri",
        height: 183,
      },
      prompts: [
        { key: "signature_dish", answer: "Korvapuustit. Naapurit ovat samaa mieltä." },
        { key: "book", answer: "Muumipappa ja meri. Luen sen joka marraskuu." },
        { key: "good_sign", answer: "Että pysähdyt saman kantarellin kohdalla." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  {
    key: "ville",
    locale: "fi",
    onboarding: {
      gender: "man",
      seeks: ["man"],
      ageWindow: { min: 44, max: 56 },
      home: "00200",
    },
    profile: {
      displayName: "Ville",
      bio: "Purjehdin kesät saaristossa ja talvet uin avannossa. Arkisin suunnittelen siltoja. Etsin jotakuta, jonka kanssa hiljaisuuskin on hyvää seuraa.",
      fields: {
        languages: ["fi", "sv", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "dont_want",
        smoking: "sometimes",
        hobbies: ["sailing", "winter_swimming", "sauna"],
        education: "maisteri",
        height: 186,
      },
      prompts: [
        { key: "boat_name", answer: "Melkein maalissa." },
        { key: "bravest", answer: "Purjehdin yksin Ahvenanmaalle. Kerran riitti." },
        { key: "sauna_rules", answer: "Avantoon ensin, juttelu vasta sen jälkeen." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  // The contact share's pair (#103): in each other's pool both ways and in no
  // other persona's, so their conversation is a match the filters allow (a
  // test says so) and the flow that shares a contact there changes nothing
  // the chat's flows read. No photos: the release has no faces of them.
  {
    key: "elina",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 35, max: 48 },
      home: "33200",
    },
    profile: {
      displayName: "Elina",
      bio: "Fysioterapeutti, joka korjaa työkseen muiden selkiä ja omansa kuntosalilla. Luen dekkareita bussissa ja kasvatan parvekkeella liikaa tomaatteja.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        smoking: "never",
        hobbies: ["reading", "gardening", "gym"],
        education: "kandi",
        height: 168,
      },
      prompts: [
        { key: "houseplants", answer: "Tomaatteja kaikki. Muille ei jäänyt tilaa." },
        { key: "bus_seat", answer: "Takana ikkunan vieressä, dekkari kädessä." },
        { key: "overrated", answer: "Aamujumppa. Sanon tämän fysioterapeuttina." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  {
    key: "jussi",
    locale: "fi",
    onboarding: {
      gender: "man",
      seeks: ["woman"],
      ageWindow: { min: 33, max: 45 },
      home: "33720",
    },
    profile: {
      displayName: "Jussi",
      bio: "Opettaja, joka viettää kesät mökillä ja talvet lukupiirissä. Teen hyvää kalakeittoa ja huonoja sanaleikkejä. Etsin jotakuta, joka nauraa niille silti.",
      fields: {
        languages: ["fi", "sv"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        smoking: "never",
        hobbies: ["cottage", "reading", "fishing"],
        education: "maisteri",
        height: 179,
      },
      prompts: [
        { key: "joke", answer: "Mikä on opettajan lempivuodenaika? Kesäloma." },
        { key: "cook_for_you", answer: "Kalakeittoa ja sanaleikkejä, joista vain toinen on hyvä." },
        { key: "cabin", answer: "Halot, rannan haravointi ja tuomarointi mölkyssä." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  // The report's pair (#351): in each other's pool both ways and in no other
  // persona's, so their conversation is a match the filters allow (a test
  // says so) and the flow that reports and blocks there changes nothing
  // another flow reads. No photos: the release has no faces of them.
  {
    key: "laura",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 26, max: 35 },
      home: "90130",
    },
    profile: {
      displayName: "Laura",
      bio: "Graafikko, joka piirtää työkseen ja kiipeilee vapaa-ajallaan. Kotona odottaa kissa ja liian monta kasvia. Etsin jotakuta, jonka kanssa käydä museoissa ja syödä liikaa jäätelöä.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "not_sure",
        smoking: "never",
        hobbies: ["drawing", "climbing", "museums"],
        education: "kandi",
        height: 170,
      },
      prompts: [
        { key: "animal_in_my_life", answer: "Kissa, joka maksaa vuokransa kehräämällä." },
        { key: "free_date", answer: "Museon ilmaisilta ja kiista parhaasta taulusta." },
        { key: "style_mistake", answer: "Itse leikattu otsatukka. Siitä on kuvia." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  {
    key: "emmi",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 27, max: 35 },
      home: "90500",
    },
    profile: {
      displayName: "Emmi",
      bio: "Sairaanhoitaja, joka viettää vapaapäivänsä metsässä tai lautapelien ääressä. Leivon sunnuntaisin ja kutsun ystävät syömään. Etsin jotakuta, joka nauttii hitaista aamuista.",
      fields: {
        languages: ["fi", "sv"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        smoking: "never",
        hobbies: ["forest_walks", "board_games", "baking"],
        education: "kandi",
        height: 165,
      },
      prompts: [
        { key: "game", answer: "Carcassonne. Pahoittelen jo etukäteen." },
        { key: "bad_day", answer: "Korvapuusti ja hiljainen metsäpolku." },
        { key: "feel_at_home", answer: "Ystävät riitelevät keittiössäni lautapelin säännöistä." },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
  // The queue's cast (#379): five women who seek women, so that each is let
  // in at once (ADR-015 §10: seeking one's own gender is no contest), all in
  // each other's pool both ways and in no other persona's (a test says so):
  // 36 and 37, above the report's pair's windows and below Kerttu.
  // Iida's queue holds the other four, Henna first, who liked her yesterday
  // (queue.ts). Complete profiles: the release's faces of them (#142). Each
  // of the four is in a band of her own from Iida's home, nearest first
  // (ADR-061 §5, §6; a test holds them to the list). None of the five has
  // answered smoking: the flow short-pool.yaml has Riikka filter on it, and
  // everybody of her pool is left out.
  {
    key: "iida",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 34, max: 44 },
      home: "00530",
    },
    profile: {
      displayName: "Iida",
      bio: "Farmaseutti, joka pyöräilee töihin ympäri vuoden ja leipoo viikonloppuisin ruisleipää. Laulan kuorossa ja kaipaan jotakuta, jonka kanssa jakaa hitaat aamut.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        hobbies: ["cycling", "baking", "making_music"],
        education: "maisteri",
        height: 167,
      },
      prompts: [
        { key: "november", answer: "Kuoroharjoituksilla ja liialla määrällä kynttilöitä." },
        { key: "headphones", answer: "Kuoron altostemma, kolmatta kertaa tänään." },
        { key: "learned_late", answer: "Että hyvät pyöräilyhanskat eivät ole turhamaisuutta." },
      ],
    },
    photos: 3,
    afterwards: "nothing",
  },
  {
    key: "henna",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 34, max: 44 },
      home: "00150",
    },
    profile: {
      displayName: "Henna",
      bio: "Meribiologi, joka viettää kesät kajakissa saariston reunalla. Talvella kirjoitan raportteja ja haaveilen kesästä. Etsin jotakuta, joka tulee mukaan aamuvarhain.",
      fields: {
        languages: ["fi", "sv", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "not_sure",
        hobbies: ["sailing", "swimming", "baking"],
        education: "tohtori",
        height: 172,
      },
      prompts: [
        { key: "fact", answer: "Itämeressä uivat samassa lahdessa hauki ja silakka." },
        { key: "leave_tomorrow", answer: "Ulkosaaristoon, kunhan kajakki mahtuu mukaan." },
        { key: "collect", answer: "Merilasia. Eniten vihreää, haaveissa sininen." },
      ],
    },
    photos: 2,
    afterwards: "nothing",
  },
  {
    key: "katja",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 34, max: 45 },
      home: "02600",
    },
    profile: {
      displayName: "Katja",
      bio: "Musiikinopettaja ja sellisti, jonka koira vie lenkille säällä kuin säällä. Metsässä hiljenen, konsertissa en. Etsin jotakuta, joka nauttii molemmista.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        hobbies: ["making_music", "dogs", "forest_walks"],
        education: "maisteri",
        height: 169,
      },
      prompts: [
        { key: "headphones", answer: "Bachin sellosarjat ja koiran läähätys." },
        { key: "rainy_day", answer: "Metsästä, märän koiran kanssa." },
        { key: "moved_me", answer: "Oppilaan ensimmäinen konsertti. Hänkin selvisi." },
      ],
    },
    photos: 2,
    afterwards: "nothing",
  },
  {
    key: "minna",
    locale: "en",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 34, max: 42 },
      home: "04200",
    },
    profile: {
      displayName: "Minna",
      bio: "Game designer by day, winter runner by choice. I make a very good chai and a passable pulla. Looking for someone to explore new cafés with.",
      fields: {
        languages: ["en", "fi"],
        intent: "open_to_either",
        hasKids: "no",
        wantsKids: "not_sure",
        hobbies: ["running", "video_games", "coffee"],
        education: "kandi",
        height: 163,
      },
      prompts: [
        { key: "game", answer: "Anything with dice. I will not say sorry." },
        { key: "best_lunch", answer: "A tiny dumpling place in Kallio. I will take you." },
        { key: "collect", answer: "Café loyalty cards. I finish very few." },
      ],
    },
    photos: 2,
    afterwards: "nothing",
  },
  {
    key: "riikka",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["woman"],
      ageWindow: { min: 35, max: 45 },
      home: "20100",
    },
    profile: {
      displayName: "Riikka",
      bio: "Puuseppä, joka korjaa vanhoja huonekaluja ja keittää parhaan lohikeiton, jonka tiedän. Viikonloppuisin kirpputoreilla. Etsin jotakuta, jolla on aikaa jutella.",
      fields: {
        languages: ["fi"],
        intent: "long_term",
        hasKids: "no",
        wantsKids: "want",
        hobbies: ["diy", "cooking", "sauna"],
        education: "toinen_aste",
        height: 174,
      },
      prompts: [
        { key: "can_fix", answer: "Melkein minkä tahansa tuolin." },
        { key: "signature_dish", answer: "Lohikeitto. Resepti on äidin, kehut otan minä." },
        { key: "made_by_hand", answer: "Jakkara, joka seisoo suorassa vinollakin lattialla." },
      ],
    },
    photos: 2,
    afterwards: "nothing",
  },
  // What you seek's (#542): in no other persona's pool, by her age and her
  // window, so the flow that changes what she seeks changes nothing another
  // reads. No photos: the release has no face of her.
  {
    key: "ritva",
    locale: "fi",
    onboarding: {
      gender: "woman",
      seeks: ["man"],
      ageWindow: { min: 60, max: 72 },
      home: "40100",
    },
    profile: {
      displayName: "Ritva",
      bio: "Eläkkeellä oleva kirjastonhoitaja, joka lukee kaiken minkä ehtii ja hoitaa palstaa Jyväskylässä. Etsin seuraa kävelyille ja konsertteihin.",
      fields: {
        languages: ["fi", "en"],
        intent: "long_term",
        hasKids: "yes_not_with_me",
        wantsKids: "dont_want",
        smoking: "never",
        hobbies: ["reading", "gardening"],
        education: "maisteri",
        height: 161,
      },
      prompts: [
        { key: "changed_mind", answer: "Äänikirjoista. Ne sopivat perunannostoon." },
        {
          key: "look_up_to",
          answer: "Palstanaapurini, joka kaivaa perunansa itse yli yhdeksänkymppisenä.",
        },
        { key: "question_for_you", answer: "Minkä kirjan luit viimeksi kahdesti?" },
      ],
    },
    photos: 0,
    afterwards: "nothing",
  },
];

/** The persona of a history; a history without a persona is a mistake in this file. */
export function personaOf(history: PersonaHistory): DemoPersona {
  const persona = DEMO_PERSONAS.find((p) => p.key === history.key);
  if (!persona) throw new Error(`no persona ${history.key}`);
  return persona;
}
