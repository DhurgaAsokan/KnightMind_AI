import type { SupportedLanguage } from '../types/chess';

export type LocalizedText = Record<SupportedLanguage, string>;

export interface BasicsQuizQuestion {
  id: string;
  question: LocalizedText;
  options: Array<{ id: string; text: LocalizedText }>;
  correctOptionId: string;
  explanation: LocalizedText;
}

export interface BasicsBoardPreset {
  id: string;
  label: string;
  fen: string;
  hint?: LocalizedText;
  goal?: LocalizedText;
  highlightSquare?: string;
}

export interface BasicsLesson {
  id: string;
  number: number;
  level: 'Beginner' | 'Basic Player' | 'Intermediate';
  title: LocalizedText;
  summary: LocalizedText;
  explanation: LocalizedText;
  steps: Record<SupportedLanguage, string[]>;
  presets: BasicsBoardPreset[];
  quiz: BasicsQuizQuestion[];
  isGuidedGame?: boolean;
}

export interface GuidedMoveStep {
  san: string;
  color: 'w' | 'b';
  title: LocalizedText;
  explanation: LocalizedText;
}

export interface BeginnerPuzzle {
  id: string;
  title: string;
  theme: string;
  fen: string;
  acceptedMovesSan: string[];
  prompt: LocalizedText;
  hint: LocalizedText;
  solutionExplanation: LocalizedText;
}

export interface GlossaryItem {
  term: string;
  category: 'Board' | 'Pieces' | 'Rules' | 'Strategy' | 'Tactics';
  definition: LocalizedText;
}

export interface BasicsBadge {
  id: string;
  title: string;
  description: string;
  requirementLabel: string;
  unlocked: boolean;
}

export const PIECE_NAMES: Record<
  'p' | 'n' | 'b' | 'r' | 'q' | 'k',
  LocalizedText
> = {
  p: { en: 'Pawn', ta: 'சிப்பாய் (Pawn)', thanglish: 'Pawn (Sippai)' },
  n: { en: 'Knight', ta: 'குதிரை (Knight)', thanglish: 'Knight (Kuthirai)' },
  b: { en: 'Bishop', ta: 'அமைச்சர் (Bishop)', thanglish: 'Bishop (Amaichar)' },
  r: { en: 'Rook', ta: 'யானை (Rook)', thanglish: 'Rook (Yaanai)' },
  q: { en: 'Queen', ta: 'ராணி (Queen)', thanglish: 'Queen (Raani)' },
  k: { en: 'King', ta: 'அரசன் (King)', thanglish: 'King (Arasan)' },
};

export const PIECE_MOVE_RULES: Record<
  'p' | 'n' | 'b' | 'r' | 'q' | 'k',
  LocalizedText
> = {
  p: {
    en: 'Pawns move forward 1 square (or 2 from their starting rank) and capture diagonally 1 square forward.',
    ta: 'சிப்பாய் முன்னோக்கி 1 கட்டம் நகரும் (தொடக்க வரிசையில் இருந்து 2 கட்டம் நகரலாம்). மூலைவிட்டமாக முன்னோக்கி 1 கட்டம் மட்டுமே வெட்டும்.',
    thanglish: 'Pawn munnadi 1 square pogum (starting rank-la irundhu 2 squares pogalam). Diagonal-aa munnadi 1 square dhaan capture pannum.',
  },
  n: {
    en: 'Knights move in an L-shape (2 squares in one direction, then 1 sideways) and are the only piece that can jump over other pieces.',
    ta: 'குதிரை L வடிவத்தில் நகரும் (2 கட்டம் ஒரு திசையில், பின்பு 1 கட்டம் பக்கவாட்டில்). மற்ற காய்களை தாண்டிச் செல்லக்கூடிய ஒரே காய் இதுதான்.',
    thanglish: 'Knight L-shape-la move aagum (2 squares straight + 1 square side). Vera pieces mela jump panna mudiyura orey piece idhu dhaan.',
  },
  b: {
    en: 'Bishops slide diagonally any number of unobstructed squares and always stay on their starting square color.',
    ta: 'அமைச்சர் மூலைவிட்டமாக எந்த தடைகளும் இல்லாமல் எத்தனை கட்டங்கள் வேண்டுமானாலும் நகரும். எப்போதும் ஒரே நிறக் கட்டங்களிலேயே செல்லும்.',
    thanglish: 'Bishop diagonal-aa block illama evvalavu squares venaalum move aagum. Always adhodha starting color square-la dhaan irukkum.',
  },
  r: {
    en: 'Rooks slide straight horizontally or vertically across any number of unobstructed squares.',
    ta: 'யானை நேராக கிடைமட்டமாகவோ அல்லது செங்குத்தாகவோ தடைகள் இல்லாமல் எத்தனை கட்டங்கள் வேண்டுமானாலும் நகரும்.',
    thanglish: 'Rook straight-aa horizontal alladhu vertical-aa block illama evvalavu squares venaalum pogum.',
  },
  q: {
    en: 'The Queen combines the Rook and Bishop, moving straight or diagonally any number of unobstructed squares.',
    ta: 'ராணி யானை மற்றும் அமைச்சர் ஆகிய இரண்டின் சக்தியையும் கொண்டது; நேராகவோ அல்லது மூலைவிட்டமாகவோ எத்தனை கட்டங்கள் வேண்டுமானாலும் நகரும்.',
    thanglish: 'Queen-kitta Rook + Bishop power irukku; straight-aa alladhu diagonal-aa block illama evvalavu squares venaalum move aagum.',
  },
  k: {
    en: 'The King moves 1 square in any direction, but never onto a square attacked by the opponent. Keep your King safe!',
    ta: 'அரசன் எந்தத் திசையிலும் 1 கட்டம் நகரும், ஆனால் எதிரியால் தாக்கப்படும் கட்டத்திற்குச் செல்ல முடியாது. அரசனை எப்போதும் பாதுகாக்கவும்!',
    thanglish: 'King endha direction-layum 1 square pogalam, aana opponent attack panra square-ku poga mudiyadhu. King-ah safe-aa vechikonga!',
  },
};

export const GUIDED_FIRST_GAME: GuidedMoveStep[] = [
  {
    san: 'e4',
    color: 'w',
    title: {
      en: '1. White Opens the Center (e4)',
      ta: '1. வெள்ளை மையத்தைத் திறக்கிறது (e4)',
      thanglish: '1. White Center-ah Open Pannudhu (e4)',
    },
    explanation: {
      en: 'White always moves first. Moving the pawn from e2 to e4 claims the center and opens diagonals for the Queen and Bishop.',
      ta: 'எப்போதும் வெள்ளை தான் முதலில் நகரும். e2 சிப்பாயை e4-க்கு நகர்த்துவது மையத்தைக் கட்டுப்படுத்தி, ராணி மற்றும் அமைச்சருக்கு பாதை திறக்கிறது.',
      thanglish: 'Always White dhaan first move. e2 pawn-ah e4-ku kondu poradhu center-ah control panni Queen & Bishop-ku vazhi open pannudhu.',
    },
  },
  {
    san: 'e5',
    color: 'b',
    title: {
      en: '1... Black Replies in the Center (e5)',
      ta: '1... கருப்பு மையத்தில் பதில் அளிக்கிறது (e5)',
      thanglish: '1... Black Center-la Reply Pannudhu (e5)',
    },
    explanation: {
      en: 'Black mirrors White with e7 to e5, fighting equally for central space and freeing Black’s pieces.',
      ta: 'கருப்பு e7 சிப்பாயை e5-க்கு நகர்த்தி மைய இடத்திற்காக சமமாகப் போட்டியிடுகிறது.',
      thanglish: 'Black e7 pawn-ah e5-ku move panni center space-kaaga equally fight pannudhu.',
    },
  },
  {
    san: 'Bc4',
    color: 'w',
    title: {
      en: '2. Develop the Bishop (Bc4)',
      ta: '2. அமைச்சரை வெளியே கொண்டு வாருங்கள் (Bc4)',
      thanglish: '2. Bishop-ah Develop Pannunga (Bc4)',
    },
    explanation: {
      en: 'White brings the light-squared Bishop out to c4. Notice how it aims directly at f7 — Black’s weakest starting pawn.',
      ta: 'வெள்ளை அமைச்சரை c4-க்கு நகர்த்துகிறது. இது கருப்பின் பலவீனமான f7 சிப்பாயை நேரடியாகக் குறிவைக்கிறது.',
      thanglish: 'White Bishop-ah c4-ku kondu varudhu. Adhu Black-oda weakest pawn-aana f7-ah direct-aa aim pannudhu.',
    },
  },
  {
    san: 'Nc6',
    color: 'b',
    title: {
      en: '2... Black Develops a Knight (Nc6)',
      ta: '2... கருப்பு குதிரையை நகர்த்துகிறது (Nc6)',
      thanglish: '2... Black Knight-ah Develop Pannudhu (Nc6)',
    },
    explanation: {
      en: 'Black brings the Knight toward the center to defend the pawn on e5. That is solid opening play.',
      ta: 'கருப்பு குதிரையை c6-க்கு நகர்த்தி e5 சிப்பாயைப் பாதுகாக்கிறது. இது சிறந்த தொடக்க ஆட்டமாகும்.',
      thanglish: 'Black Knight-ah c6-ku kondu vandhu e5 pawn-ah defend pannudhu. Idhu nalla opening move.',
    },
  },
  {
    san: 'Qh5',
    color: 'w',
    title: {
      en: '3. White Threatens f7 (Qh5)',
      ta: '3. வெள்ளை f7-ஐ மிரட்டுகிறது (Qh5)',
      thanglish: '3. White f7-ah Threaten Pannudhu (Qh5)',
    },
    explanation: {
      en: 'White brings out the Queen attacking both e5 and f7. Together, the Bishop on c4 and Queen on h5 create a checkmate threat on f7.',
      ta: 'வெள்ளை ராணியை h5-க்கு நகர்த்தி e5 மற்றும் f7 ஆகிய இரண்டையும் தாக்குகிறது. c4 அமைச்சருடன் சேர்ந்து f7-ல் செக்மேட் மிரட்டலை உருவாக்குகிறது.',
      thanglish: 'White Queen-ah h5-ku eduthu e5 & f7 rendu squares-aiyum attack pannudhu. c4 Bishop-oda serndhu f7-la checkmate threat create pannudhu.',
    },
  },
  {
    san: 'Nf6',
    color: 'b',
    title: {
      en: '3... A Common Beginner Mistake (Nf6?)',
      ta: '3... ஆரம்ப நிலை வீரர்களின் பொதுவான தவறு (Nf6?)',
      thanglish: '3... Common Beginner Mistake (Nf6?)',
    },
    explanation: {
      en: 'Black attacks White’s Queen with the Knight, forgetting that f7 is still undefended! Always check your opponent’s threats before attacking.',
      ta: 'கருப்பு ராணியைத் தாக்குகிறது, ஆனால் f7 பாதுகாப்பின்றி இருப்பதை மறந்துவிட்டது! எப்போதும் எதிரியின் மிரட்டலை முதலில் கவனிக்கவும்.',
      thanglish: 'Black Queen-ah attack pannudhu, aana f7 unprotected-aa irukkuradha marandhuduchu! Always first opponent threat-ah check pannunga.',
    },
  },
  {
    san: 'Qxf7#',
    color: 'w',
    title: {
      en: '4. Checkmate! (Qxf7#)',
      ta: '4. செக்மேட்! (Qxf7#)',
      thanglish: '4. Checkmate! (Qxf7#)',
    },
    explanation: {
      en: 'The Queen captures f7, putting the Black King in check. The King cannot capture the Queen because the Bishop on c4 protects it, and there are no safe escape squares. Game over — Scholar’s Mate!',
      ta: 'ராணி f7-ஐ வெட்டி கருப்பு அரசனுக்கு செக் வைக்கிறது. c4 அமைச்சர் ராணியைப் பாதுகாப்பதால் அரசனால் வெட்ட முடியாது; தப்பிக்கவும் இடமில்லை. ஆட்டம் முடிந்தது — இது செக்மேட்!',
      thanglish: 'Queen f7-ah capture panni King-ku check vaikudhu. c4 Bishop Queen-ah protect pannudhu, escape square-um illa. Game over — Scholar’s Mate!',
    },
  },
];

export const CHESS_BASICS_LESSONS: BasicsLesson[] = [
  {
    id: 'intro',
    number: 1,
    level: 'Beginner',
    title: {
      en: 'Introduction to Chess',
      ta: 'சதுரங்க அறிமுகம்',
      thanglish: 'Chess Intro — Basic-aa Purinjukalam',
    },
    summary: {
      en: 'Learn the goal of chess, how players take turns, and why every move matters.',
      ta: 'சதுரங்கத்தின் நோக்கம், வீரர்கள் முறைமாறி விளையாடுவது மற்றும் ஒவ்வொரு நகர்வின் முக்கியத்துவத்தைக் கற்றுக்கொள்ளுங்கள்.',
      thanglish: 'Chess-oda goal enna, turns eppadi varum, and ovvoru move-um yen important nu kathukonga.',
    },
    explanation: {
      en: 'Chess is a strategy board game played between two players: White and Black. Each player begins with 16 pieces on an 8 by 8 board. The ultimate goal is not to capture every piece, but to trap the opponent’s King so it cannot escape — that is called checkmate. White always makes the first move, and then players alternate one move at a time.',
      ta: 'சதுரங்கம் என்பது வெள்ளை மற்றும் கருப்பு ஆகிய இரு வீரர்கள் விளையாடும் சிந்தனை விளையாட்டு. ஒவ்வொரு வீரரும் 8x8 பலகையில் 16 காய்களுடன் தொடங்குவார்கள். எதிரியின் அரசனை தப்பிக்க முடியாமல் சிக்க வைப்பதே (செக்மேட்) சதுரங்கத்தின் முக்கிய நோக்கம். எப்போதும் வெள்ளை முதலில் நகரும், பிறகு இருவரும் மாறி மாறி ஒரு நகர்வு செய்வார்கள்.',
      thanglish: 'Chess oru two-player strategy game — White vs Black. Ovvoru player-kittayum 16 pieces irukkum on an 8x8 board. Main goal ella pieces-aiyum capture panradhu illa — opponent King-ah trap panni escape illama panradhu dhaan checkmate. Always White first move pannum, apram maathi maathi oru move pannanum.',
    },
    steps: {
      en: [
        'Each player starts with 16 pieces: 1 King, 1 Queen, 2 Rooks, 2 Bishops, 2 Knights, and 8 Pawns.',
        'White always plays the first move.',
        'Players take turns making exactly one legal move.',
        'Trap the opponent’s King with no escape (checkmate) to win.',
      ],
      ta: [
        'ஒவ்வொரு வீரருக்கும் 16 காய்கள்: 1 அரசன், 1 ராணி, 2 யானைகள், 2 அமைச்சர்கள், 2 குதிரைகள், 8 சிப்பாய்கள்.',
        'எப்போதும் வெள்ளை தான் முதல் நகர்வைச் செய்யும்.',
        'இரு வீரர்களும் மாறி மாறி ஒரு சரியான நகர்வைச் செய்வார்கள்.',
        'எதிரியின் அரசனை தப்பிக்க விடாமல் சிக்க வைத்தால் (செக்மேட்) வெற்றி.',
      ],
      thanglish: [
        'Ovvoru side-kittayum 16 pieces: 1 King, 1 Queen, 2 Rooks, 2 Bishops, 2 Knights, 8 Pawns.',
        'White dhaan eppovum first move pannum.',
        'Turns maathi maathi oru legal move dhaan pannanum.',
        'Opponent King-ah escape illama trap pannaa (checkmate) neenga win.',
      ],
    },
    presets: [
      {
        id: 'start-pos',
        label: 'Starting Position',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        goal: {
          en: 'Try moving a White pawn (for example e2 to e4) to start the game!',
          ta: 'ஆட்டத்தைத் தொடங்க ஒரு வெள்ளை சிப்பாயை (உதாரணம்: e2 முதல் e4) நகர்த்திப் பாருங்கள்!',
          thanglish: 'Game start panna oru White pawn-ah (example: e2 to e4) move panni paarunga!',
        },
      },
    ],
    quiz: [
      {
        id: 'intro-q1',
        question: {
          en: 'Who always makes the first move in a game of chess?',
          ta: 'சதுரங்கத்தில் எப்போதும் முதலில் நகர்வது யார்?',
          thanglish: 'Chess game-la eppovum first move yaar pannuvaanga?',
        },
        options: [
          { id: 'w', text: { en: 'White', ta: 'வெள்ளை', thanglish: 'White' } },
          { id: 'b', text: { en: 'Black', ta: 'கருப்பு', thanglish: 'Black' } },
          { id: 'r', text: { en: 'Whoever is older', ta: 'மூத்தவர்', thanglish: 'Yaar periyavangalo avanga' } },
        ],
        correctOptionId: 'w',
        explanation: {
          en: 'In standard chess rules, White always moves first.',
          ta: 'சதுரங்க விதிகளின்படி எப்போதும் வெள்ளை தான் முதலில் நகரும்.',
          thanglish: 'Official chess rules-padi always White dhaan first move pannum.',
        },
      },
      {
        id: 'intro-q2',
        question: {
          en: 'How many pieces does each player start with?',
          ta: 'ஒவ்வொரு வீரரும் எத்தனை காய்களுடன் தொடங்குவார்கள்?',
          thanglish: 'Ovvoru player-um ethanai pieces-oda start pannuvaanga?',
        },
        options: [
          { id: '8', text: { en: '8 pieces', ta: '8 காய்கள்', thanglish: '8 pieces' } },
          { id: '16', text: { en: '16 pieces', ta: '16 காய்கள்', thanglish: '16 pieces' } },
          { id: '32', text: { en: '32 pieces', ta: '32 காய்கள்', thanglish: '32 pieces' } },
        ],
        correctOptionId: '16',
        explanation: {
          en: 'Each side gets 16 pieces (32 pieces total on the board).',
          ta: 'ஒவ்வொரு பக்கமும் 16 காய்கள் (மொத்தம் 32 காய்கள்).',
          thanglish: 'Oru side-ku 16 pieces (total board-la 32 pieces irukkum).',
        },
      },
    ],
  },
  {
    id: 'board',
    number: 2,
    level: 'Beginner',
    title: {
      en: 'Understanding the Chessboard',
      ta: 'சதுரங்கப் பலகையைப் புரிந்துகொள்வது',
      thanglish: 'Chessboard Layout Purinjukalam',
    },
    summary: {
      en: 'Understand the 64 squares, files (a–h), ranks (1–8), and proper board setup.',
      ta: '64 கட்டங்கள், நெடுவரிசைகள் (a–h), கிடைவரிசைகள் (1–8) மற்றும் சரியான பலகை அமைப்பை அறிக.',
      thanglish: '64 squares, files (a–h), ranks (1–8), and correct setup eppadi nu therinjukonga.',
    },
    explanation: {
      en: 'A chessboard has 64 alternating light and dark squares arranged in 8 columns and 8 rows. The vertical columns are called files and are labeled a through h. The horizontal rows are called ranks and are numbered 1 through 8. Every square has a unique coordinate like e4 or h8. When setting up the board, make sure the bottom-right corner square is always a light square ("White on right").',
      ta: 'சதுரங்கப் பலகையில் 8 நெடுவரிசைகளிலும் 8 கிடைவரிசைகளிலும் 64 வெள்ளை மற்றும் கருப்பு கட்டங்கள் உள்ளன. செங்குத்து வரிசைகளை "files" (a–h) என்றும், கிடைமட்ட வரிசைகளை "ranks" (1–8) என்றும் அழைக்கிறோம். ஒவ்வொரு கட்டத்திற்கும் e4 அல்லது h8 போன்ற தனிப் பெயர் உண்டு. பலகையை வைக்கும்போது வலது கீழ் மூலை கட்டம் எப்போதும் வெளிர் நிறமாக இருக்க வேண்டும்.',
      thanglish: 'Chessboard-la 64 light & dark squares irukkum (8 columns x 8 rows). Vertical columns-ah files (a to h) nu solluvom, horizontal rows-ah ranks (1 to 8) nu solluvom. Ovvoru square-kum e4, h8 maadhiri oru name irukkum. Remember: bottom-right corner always light square-aa irukkanum ("White on right").',
    },
    steps: {
      en: [
        'Files run up and down and use letters a through h.',
        'Ranks run left to right and use numbers 1 through 8.',
        'Always place a light square in each player’s bottom-right corner.',
        'White starts on ranks 1 and 2; Black starts on ranks 7 and 8.',
      ],
      ta: [
        'Files மேலிருந்து கீழாக a முதல் h வரை இருக்கும்.',
        'Ranks இடமிருந்து வலமாக 1 முதல் 8 வரை இருக்கும்.',
        'இரு வீரர்களின் வலது கீழ் மூலையிலும் வெளிர் நிறக் கட்டம் இருக்க வேண்டும்.',
        'வெள்ளை காய்கள் 1, 2-ஆம் வரிசைகளிலும்; கருப்பு காய்கள் 7, 8-ஆம் வரிசைகளிலும் இருக்கும்.',
      ],
      thanglish: [
        'Files mela-keezha a-la irundhu h varaikum irukkum.',
        'Ranks left-to-right 1-la irundhu 8 varaikum irukkum.',
        'Ovvoru player-oda bottom-right corner-la light square irukkanum.',
        'White ranks 1 & 2-la start pannum; Black ranks 7 & 8-la irukkum.',
      ],
    },
    presets: [
      {
        id: 'center-squares',
        label: 'Center Control (e4, d4, e5, d5)',
        fen: '4k3/8/8/3pp3/3PP3/8/8/4K3 w - - 0 1',
        goal: {
          en: 'The four middle squares (d4, e4, d5, e5) form the heart of the board.',
          ta: 'நடுவில் உள்ள நான்கு கட்டங்கள் (d4, e4, d5, e5) பலகையின் இதயம் போன்றவை.',
          thanglish: 'Middle-la irukkura d4, e4, d5, e5 dhaan board-oda heart — center squares!',
        },
      },
    ],
    quiz: [
      {
        id: 'board-q1',
        question: {
          en: 'What color square must be on each player’s bottom-right corner?',
          ta: 'ஒவ்வொரு வீரரின் வலது கீழ் மூலையில் எந்த நிறக் கட்டம் இருக்க வேண்டும்?',
          thanglish: 'Player-oda bottom-right corner-la endha color square irukkanum?',
        },
        options: [
          { id: 'light', text: { en: 'Light square', ta: 'வெளிர் நிறக் கட்டம்', thanglish: 'Light square' } },
          { id: 'dark', text: { en: 'Dark square', ta: 'அடர் நிறக் கட்டம்', thanglish: 'Dark square' } },
        ],
        correctOptionId: 'light',
        explanation: {
          en: 'Always remember the rule "White on right" — the corner square h1 (and a8 for Black) is light.',
          ta: '"White on right" விதியின்படி வலது கீழ் மூலை h1 எப்போதும் வெளிர் நிறமாக இருக்கும்.',
          thanglish: '"White on right" rule-padi h1 (White-ku) and a8 (Black-ku) light square-aa irukkanum.',
        },
      },
      {
        id: 'board-q2',
        question: {
          en: 'What do we call the vertical columns labeled a through h?',
          ta: 'a முதல் h வரையிலான செங்குத்து வரிசைகளை என்னவென்று அழைக்கிறோம்?',
          thanglish: 'a-la irundhu h varaikkum irukkura vertical columns-ku enna per?',
        },
        options: [
          { id: 'files', text: { en: 'Files', ta: 'Files (நெடுவரிசைகள்)', thanglish: 'Files' } },
          { id: 'ranks', text: { en: 'Ranks', ta: 'Ranks (கிடைவரிசைகள்)', thanglish: 'Ranks' } },
          { id: 'diags', text: { en: 'Diagonals', ta: 'மூலைவிட்டங்கள்', thanglish: 'Diagonals' } },
        ],
        correctOptionId: 'files',
        explanation: {
          en: 'Files are the vertical columns (a–h). Ranks are the horizontal rows (1–8).',
          ta: 'செங்குத்து வரிசைகள் Files (a–h); கிடைமட்ட வரிசைகள் Ranks (1–8).',
          thanglish: 'Vertical columns = Files (a–h). Horizontal rows = Ranks (1–8).',
        },
      },
    ],
  },
  {
    id: 'pieces',
    number: 3,
    level: 'Beginner',
    title: {
      en: 'Learning All Six Chess Pieces',
      ta: 'ஆறு சதுரங்கக் காய்களையும் அறிக',
      thanglish: '6 Chess Pieces & Points Kathukalam',
    },
    summary: {
      en: 'Meet the King, Queen, Rook, Bishop, Knight, and Pawn — and learn their relative point values.',
      ta: 'அரசன், ராணி, யானை, அமைச்சர், குதிரை, சிப்பாய் ஆகியவற்றையும் அவற்றின் மதிப்பையும் அறிக.',
      thanglish: 'King, Queen, Rook, Bishop, Knight, Pawn — idhoda value & role enna nu therinjukonga.',
    },
    explanation: {
      en: 'There are six types of chess pieces. The Pawn is worth 1 point. Knights and Bishops are minor pieces worth about 3 points each. The Rook is a major piece worth 5 points. The Queen is your strongest attacking piece worth 9 points. The King is priceless because losing it means checkmate and the end of the game. Remember "Queen on her own color" when placing the back row: White’s Queen starts on light square d1, and Black’s Queen starts on dark square d8.',
      ta: 'சதுரங்கத்தில் ஆறு வகையான காய்கள் உள்ளன. சிப்பாய் மதிப்பு 1 புள்ளி. குதிரை மற்றும் அமைச்சர் தலா 3 புள்ளிகள். யானை 5 புள்ளிகள். ராணி மிக சக்திவாய்ந்த காய், மதிப்பு 9 புள்ளிகள். அரசனின் மதிப்பு அளவிட முடியாதது, ஏனெனில் அரசனை இழந்தால் ஆட்டம் முடியும். வெள்ளை ராணி எப்போதும் வெளிர் நிற d1 கட்டத்திலும், கருப்பு ராணி அடர் நிற d8 கட்டத்திலும் அமரும்.',
      thanglish: 'Chess-la 6 types of pieces irukku. Pawn = 1 point. Knight & Bishop = 3 points each. Rook = 5 points. Queen = 9 points (strongest!). King = priceless because checkmate aanaa game over. Setup tip: "Queen on her own color" — White Queen light square d1-la, Black Queen dark square d8-la.',
    },
    steps: {
      en: [
        'Pawn = 1 point (front line of defense and future Queens).',
        'Knight = 3 points · Bishop = 3 points (minor pieces).',
        'Rook = 5 points · Queen = 9 points (major attacking pieces).',
        'King = Priceless (if checkmated, the game ends).',
      ],
      ta: [
        'சிப்பாய் = 1 புள்ளி (முன்னணிப் பாதுகாப்பு, எதிர்காலத்தில் ராணியாக மாறலாம்).',
        'குதிரை = 3 புள்ளிகள் · அமைச்சர் = 3 புள்ளிகள்.',
        'யானை = 5 புள்ளிகள் · ராணி = 9 புள்ளிகள்.',
        'அரசன் = விலைமதிப்பற்றது (செக்மேட் ஆனால் தோல்வி).',
      ],
      thanglish: [
        'Pawn = 1 point (front line & promotion-la Queen aagalam).',
        'Knight = 3 points · Bishop = 3 points.',
        'Rook = 5 points · Queen = 9 points.',
        'King = Priceless (checkmate aanaa game finish).',
      ],
    },
    presets: [
      {
        id: 'back-rank',
        label: 'Full Army Setup',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        goal: {
          en: 'Notice how the White Queen starts on light square d1, matching her own color.',
          ta: 'வெள்ளை ராணி வெளிர் நிற d1 கட்டத்தில் அமைந்திருப்பதைக் கவனியுங்கள்.',
          thanglish: 'White Queen light square d1-la irukkura setup-ah note pannunga.',
        },
      },
    ],
    quiz: [
      {
        id: 'pieces-q1',
        question: {
          en: 'Which piece is worth 9 points and is the most powerful attacker?',
          ta: '9 புள்ளிகள் மதிப்புள்ள மிக சக்திவாய்ந்த காய் எது?',
          thanglish: '9 points value ulla strongest attacking piece edhu?',
        },
        options: [
          { id: 'r', text: { en: 'Rook', ta: 'யானை', thanglish: 'Rook' } },
          { id: 'q', text: { en: 'Queen', ta: 'ராணி', thanglish: 'Queen' } },
          { id: 'n', text: { en: 'Knight', ta: 'குதிரை', thanglish: 'Knight' } },
        ],
        correctOptionId: 'q',
        explanation: {
          en: 'The Queen is worth 9 points because she moves like both a Rook and a Bishop.',
          ta: 'யானை மற்றும் அமைச்சர் போல நகர்வதால் ராணிக்கு 9 புள்ளிகள் மதிப்பு.',
          thanglish: 'Queen-kitta Rook & Bishop rendu movement-um irukkuradhala 9 points value.',
        },
      },
      {
        id: 'pieces-q2',
        question: {
          en: 'On which starting square is the White Queen placed?',
          ta: 'வெள்ளை ராணி எந்த தொடக்கக் கட்டத்தில் வைக்கப்படும்?',
          thanglish: 'White Queen endha starting square-la irukkum?',
        },
        options: [
          { id: 'd1', text: { en: 'd1 (light square)', ta: 'd1 (வெளிர் கட்டம்)', thanglish: 'd1 (light square)' } },
          { id: 'e1', text: { en: 'e1 (dark square)', ta: 'e1 (அடர் கட்டம்)', thanglish: 'e1 (dark square)' } },
        ],
        correctOptionId: 'd1',
        explanation: {
          en: 'White’s Queen starts on d1 (light) and White’s King starts on e1 (dark).',
          ta: 'வெள்ளை ராணி d1 (வெளிர்) கட்டத்திலும், அரசன் e1 (அடர்) கட்டத்திலும் இருக்கும்.',
          thanglish: 'White Queen d1-la, White King e1-la start pannum.',
        },
      },
    ],
  },
  {
    id: 'movement',
    number: 4,
    level: 'Beginner',
    title: {
      en: 'How Each Chess Piece Moves',
      ta: 'ஒவ்வொரு காயும் நகரும் முறை',
      thanglish: 'Ovvoru Piece-um Eppadi Move Aagum',
    },
    summary: {
      en: 'Select each piece preset below on the interactive board to highlight its legal squares and practice moves.',
      ta: 'கீழே உள்ள ஒவ்வொரு காயையும் தேர்ந்தெடுத்து, அது நகரக்கூடிய சரியான கட்டங்களைப் பலகையில் பார்த்து பயிற்சி செய்யுங்கள்.',
      thanglish: 'Keela irukkura ovvoru piece preset-aiyum select panni board-la legal squares highlight aaguradha practice pannunga.',
    },
    explanation: {
      en: 'Each piece has a unique movement pattern. Tap any piece on the chessboard to highlight every legal destination square and see why it is legal. Try switching presets below for the King, Queen, Rook, Bishop, Knight, and Pawn (including pawn captures). Only the Knight can jump over other pieces; Pawns move straight forward but capture diagonally.',
      ta: 'ஒவ்வொரு காய்க்கும் தனித்துவமான நகர்வு முறை உள்ளது. பலகையில் எந்தக் காயையும் தொட்டால் அது செல்லக்கூடிய சரியான கட்டங்கள் ஒளிரும். அரசன், ராணி, யானை, அமைச்சர், குதிரை, சிப்பாய் ஆகிய அனைத்திற்கும் கீழே உள்ள எடுத்துக்காட்டுகளை மாற்றிப் பயிற்சி செய்யுங்கள்.',
      thanglish: 'Ovvoru piece-kum unique movement rule irukku. Board-la endha piece-ah click panninaalum adhodha legal squares highlight aagum + yen legal nu explain pannum. Keela irukkura King, Queen, Rook, Bishop, Knight, Pawn presets ellathaiyum click panni practice pannunga.',
    },
    steps: {
      en: [
        'Click a preset button (King, Queen, Rook, Bishop, Knight, or Pawn).',
        'Tap the piece on the board to see all legal squares highlighted in gold.',
        'Read the explanation below the board to understand why those squares are legal.',
        'Make a move and click Reset to explore another square!',
      ],
      ta: [
        'ஒரு காய் எடுத்துக்காட்டை (அரசன், ராணி, யானை, அமைச்சர், குதிரை, சிப்பாய்) தேர்ந்தெடுக்கவும்.',
        'பலகையில் அந்தக் காயைத் தொட்டு தங்க நிறத்தில் ஒளிரும் சரியான கட்டங்களைப் பார்க்கவும்.',
        'பலகைக்குக் கீழே உள்ள விளக்கத்தைப் படித்துப் புரிந்துகொள்ளவும்.',
        'நகர்த்திப் பார்த்துவிட்டு Reset மூலம் மீண்டும் முயற்சிக்கவும்!',
      ],
      thanglish: [
        'King, Queen, Rook, Bishop, Knight, or Pawn preset button-ah click pannunga.',
        'Board-la piece-ah click pannunga — gold dots/rings legal squares kaattum.',
        'Keela irukkura explanation padichu yen legal nu purinjukonga.',
        'Oru move panni result paathutu Reset click panni vera move try pannunga!',
      ],
    },
    presets: [
      {
        id: 'king-move',
        label: 'King',
        fen: '4k3/8/8/8/3K4/8/8/8 w - - 0 1',
        goal: {
          en: 'Click the White King on d4 — it moves 1 square in any direction.',
          ta: 'd4-ல் உள்ள வெள்ளை அரசனைத் தொடவும் — எந்தத் திசையிலும் 1 கட்டம் நகரும்.',
          thanglish: 'd4-la irukkura White King-ah click pannunga — 1 square any direction!',
        },
      },
      {
        id: 'queen-move',
        label: 'Queen',
        fen: '4k3/8/8/8/3Q4/8/8/4K3 w - - 0 1',
        goal: {
          en: 'Click the White Queen on d4 — straight and diagonal lines combine!',
          ta: 'd4-ல் உள்ள வெள்ளை ராணியைத் தொடவும் — நேராகவும் மூலைவிட்டமாகவும் செல்லும்.',
          thanglish: 'd4-la irukkura White Queen-ah click pannunga — straight + diagonal!',
        },
      },
      {
        id: 'rook-move',
        label: 'Rook',
        fen: '4k3/8/3p4/8/3R2p1/8/8/4K3 w - - 0 1',
        goal: {
          en: 'Click the Rook on d4 — it slides straight and can capture pawns on d6 or g4.',
          ta: 'd4-ல் உள்ள யானையைத் தொடவும் — நேராகச் சென்று d6 அல்லது g4 சிப்பாய்களை வெட்டலாம்.',
          thanglish: 'd4 Rook-ah click pannunga — straight-aa slide panni d6/g4 pawn capture pannalam.',
        },
      },
      {
        id: 'bishop-move',
        label: 'Bishop',
        fen: '4k3/8/5p2/8/3B4/8/8/4K3 w - - 0 1',
        goal: {
          en: 'Click the Bishop on d4 — notice it stays on light squares diagonally.',
          ta: 'd4-ல் உள்ள அமைச்சரைத் தொடவும் — மூலைவிட்ட வெளிர் கட்டங்களிலேயே நகரும்.',
          thanglish: 'd4 Bishop-ah click pannunga — diagonal light squares-la mattum pogum.',
        },
      },
      {
        id: 'knight-move',
        label: 'Knight',
        fen: '4k3/8/8/3pp3/3PN3/3PP3/8/4K3 w - - 0 1',
        goal: {
          en: 'Click the Knight on e4 — it jumps right over surrounding pawns in an L-shape!',
          ta: 'e4-ல் உள்ள குதிரையைத் தொடவும் — சிப்பாய்களைத் தாண்டி L வடிவத்தில் குதிக்கும்!',
          thanglish: 'e4 Knight-ah click pannunga — pawns mela jump panni L-shape move aagum!',
        },
      },
      {
        id: 'pawn-move',
        label: 'Pawn & Capture',
        fen: '4k3/8/8/8/8/3p1p2/4P3/4K3 w - - 0 1',
        goal: {
          en: 'Click the Pawn on e2 — it can advance 1 or 2 squares, OR capture diagonally on d3 or f3!',
          ta: 'e2 சிப்பாயைத் தொடவும் — முன்னோக்கி 1 அல்லது 2 கட்டம் நகரலாம், அல்லது d3 / f3 சிப்பாயை மூலைவிட்டமாக வெட்டலாம்!',
          thanglish: 'e2 Pawn-ah click pannunga — munnadi 1/2 squares pogalam, alladhu d3/f3 diagonal capture pannalam!',
        },
      },
    ],
    quiz: [
      {
        id: 'move-q1',
        question: {
          en: 'Which piece is allowed to jump over other pieces?',
          ta: 'மற்ற காய்களைத் தாண்டிச் செல்லக்கூடிய ஒரே காய் எது?',
          thanglish: 'Vera pieces mela jump panna mudiyura orey piece edhu?',
        },
        options: [
          { id: 'b', text: { en: 'Bishop', ta: 'அமைச்சர்', thanglish: 'Bishop' } },
          { id: 'n', text: { en: 'Knight', ta: 'குதிரை', thanglish: 'Knight' } },
          { id: 'r', text: { en: 'Rook', ta: 'யானை', thanglish: 'Rook' } },
        ],
        correctOptionId: 'n',
        explanation: {
          en: 'The Knight moves in an L-shape and is the only piece that can jump over occupied squares.',
          ta: 'குதிரை மட்டுமே L வடிவத்தில் மற்ற காய்களைத் தாண்டிச் செல்ல முடியும்.',
          thanglish: 'Knight mattum dhaan L-shape-la matha pieces mela jump pannum.',
        },
      },
      {
        id: 'move-q2',
        question: {
          en: 'How does a Pawn capture an enemy piece?',
          ta: 'சிப்பாய் எதிரியின் காயை எவ்வாறு வெட்டும்?',
          thanglish: 'Pawn opponent piece-ah eppadi capture pannum?',
        },
        options: [
          { id: 'straight', text: { en: 'Straight forward', ta: 'நேராக முன்னோக்கி', thanglish: 'Straight-aa munnadi' } },
          { id: 'diag', text: { en: 'Diagonally forward 1 square', ta: 'மூலைவிட்டமாக முன்னோக்கி 1 கட்டம்', thanglish: 'Diagonal-aa munnadi 1 square' } },
        ],
        correctOptionId: 'diag',
        explanation: {
          en: 'Pawns march straight forward, but they always capture diagonally one square ahead.',
          ta: 'சிப்பாய் நேராக நகர்ந்தாலும், மூலைவிட்டமாக முன்னோக்கி 1 கட்டத்திலேயே வெட்டும்.',
          thanglish: 'Pawn straight-aa move aanaalum, diagonal-aa munnadi 1 square dhaan capture pannum.',
        },
      },
    ],
  },
  {
    id: 'special-rules',
    number: 5,
    level: 'Basic Player',
    title: {
      en: 'Special Chess Rules',
      ta: 'சிறப்பு சதுரங்க விதிகள்',
      thanglish: 'Special Rules — Castling, En Passant & Promotion',
    },
    summary: {
      en: 'Practice Castling, En Passant, and Pawn Promotion directly on the chessboard.',
      ta: 'கோட்டை கட்டுதல் (Castling), என் பாசான்ட் (En Passant), மற்றும் சிப்பாய் பதவி உயர்வு (Promotion) ஆகியவற்றைப் பயிற்சி செய்யுங்கள்.',
      thanglish: 'Castling, En Passant, and Pawn Promotion-ah board-la direct-aa try panni paarunga.',
    },
    explanation: {
      en: 'Chess has three famous special rules. First, Castling lets you tuck your King to safety and activate your Rook in one move: move the King 2 squares toward an unmoved Rook, and the Rook hops over. Second, En Passant lets your pawn capture an enemy pawn that just jumped 2 squares past it. Third, Pawn Promotion turns any pawn reaching the opposite back rank into a Queen, Rook, Bishop, or Knight. Try all three live on the board below!',
      ta: 'சதுரங்கத்தில் மூன்று சிறப்பு விதிகள் உள்ளன. முதலாவது Castling — ஒரே நகர்வில் அரசனைப் பாதுகாத்து யானையைக் களமிறக்கலாம். இரண்டாவது En Passant — எதிரி சிப்பாய் 2 கட்டம் தாண்டி வரும்போது அதைப் பக்கவாட்டில் வெட்டும் சிறப்பு விதி. மூன்றாவது Promotion — கடைசி வரிசையை அடையும் சிப்பாயை ராணி, யானை, அமைச்சர் அல்லது குதிரையாக மாற்றலாம்.',
      thanglish: 'Chess-la 3 special rules irukku. 1) Castling: King-ah 2 squares Rook pakkam move panna King safe aagum + Rook jump panni varum. 2) En Passant: Opponent pawn 2 squares jump panni unga pawn pakkathula vandhaa, immediate next move-la diagonal-aa capture pannalam. 3) Promotion: Pawn 8th rank reach aanaa Queen, Rook, Bishop, or Knight-aa promote pannalam.',
    },
    steps: {
      en: [
        'Castling: Neither King nor Rook has moved, no pieces between them, King not in/passing through check.',
        'En Passant: Only possible immediately after an enemy pawn advances 2 squares beside yours.',
        'Promotion: Choose Queen (most common), Rook, Bishop, or Knight on the 8th/1st rank.',
      ],
      ta: [
        'Castling: அரசன், யானை நகரவில்லை, நடுவில் காய்கள் இல்லை, செக் இல்லை என்றால் செய்யலாம்.',
        'En Passant: எதிரி சிப்பாய் 2 கட்டம் நகர்ந்த உடனேயே செய்ய வேண்டிய நகர்வு.',
        'Promotion: கடைசி வரிசையை அடைந்ததும் ராணி, யானை, அமைச்சர் அல்லது குதிரையைத் தேர்ந்தெடுக்கவும்.',
      ],
      thanglish: [
        'Castling: King & Rook move aagala, naduvula pieces illa, check illa na castling pannalam.',
        'En Passant: Enemy pawn 2 squares vandha immediate next turn-la dhaan capture panna mudiyum.',
        'Promotion: 8th rank reach pannaa Queen/Rook/Bishop/Knight select pannalam.',
      ],
    },
    presets: [
      {
        id: 'castling',
        label: 'Try Castling (O-O)',
        fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
        goal: {
          en: 'Select the White King on e1 and move it to g1 (kingside) or c1 (queenside) to castle!',
          ta: 'e1-ல் உள்ள வெள்ளை அரசனைத் தொட்டு g1 அல்லது c1-க்கு நகர்த்தி Castling செய்யுங்கள்!',
          thanglish: 'e1 White King-ah click panni g1 or c1 move pannunga — Rook auto-aa jump aagum!',
        },
      },
      {
        id: 'en-passant',
        label: 'Try En Passant (exd6)',
        fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2',
        goal: {
          en: 'Black just moved d7-d5! Select your pawn on e5 and capture diagonally on d6 (en passant).',
          ta: 'கருப்பு d7-d5 நகர்த்தியது! e5 சிப்பாயைத் தொட்டு d6 கட்டத்தில் En Passant வெட்டு செய்யுங்கள்.',
          thanglish: 'Black d7-d5 move pannirukku! e5 pawn-ah click panni d6-la en passant capture pannunga.',
        },
      },
      {
        id: 'promotion',
        label: 'Try Promotion (e8=Q)',
        fen: 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1',
        goal: {
          en: 'Push your pawn from e7 to e8 and choose a piece to promote into!',
          ta: 'e7 சிப்பாயை e8-க்கு நகர்த்தி புதிய காயைத் தேர்ந்தெடுக்கவும்!',
          thanglish: 'e7 pawn-ah e8-ku push panni Queen/Rook/Bishop/Knight promote pannunga!',
        },
      },
    ],
    quiz: [
      {
        id: 'spec-q1',
        question: {
          en: 'Can you castle out of check?',
          ta: 'அரசன் செக்-ல் இருக்கும்போது Castling செய்யலாமா?',
          thanglish: 'King check-la irukkumbodhu castle panna mudiyuma?',
        },
        options: [
          { id: 'yes', text: { en: 'Yes', ta: 'ஆம்', thanglish: 'Yes' } },
          { id: 'no', text: { en: 'No', ta: 'இல்லை', thanglish: 'No' } },
        ],
        correctOptionId: 'no',
        explanation: {
          en: 'You cannot castle while in check, through check, or into check.',
          ta: 'செக்-ல் இருக்கும்போதும், செக் வழியாகவும், செக் கட்டத்திற்கும் Castling செய்ய முடியாது.',
          thanglish: 'Check-la irukkumbodhum, check square cross panniyum castle panna mudiyadhu.',
        },
      },
      {
        id: 'spec-q2',
        question: {
          en: 'When a pawn reaches the last rank, which piece can it NOT become?',
          ta: 'சிப்பாய் கடைசி வரிசையை அடையும்போது எந்தக் காயாக மாற முடியாது?',
          thanglish: 'Pawn 8th rank reach aanaa endha piece-aa maara mudiyadhu?',
        },
        options: [
          { id: 'q', text: { en: 'Queen', ta: 'ராணி', thanglish: 'Queen' } },
          { id: 'k', text: { en: 'King', ta: 'அரசன்', thanglish: 'King' } },
          { id: 'n', text: { en: 'Knight', ta: 'குதிரை', thanglish: 'Knight' } },
        ],
        correctOptionId: 'k',
        explanation: {
          en: 'A pawn can promote into a Queen, Rook, Bishop, or Knight — never a King.',
          ta: 'சிப்பாய் ராணி, யானை, அமைச்சர், குதிரையாக மட்டுமே மாறும் — அரசனாக மாற முடியாது.',
          thanglish: 'Pawn Queen, Rook, Bishop, or Knight-aa dhaan promote aagum — King aaga mudiyadhu.',
        },
      },
    ],
  },
  {
    id: 'start-game',
    number: 6,
    level: 'Basic Player',
    title: {
      en: 'How to Start and Play a Game',
      ta: 'ஆட்டத்தைத் தொடங்குவது மற்றும் விளையாடுவது',
      thanglish: 'Game Start & Opening Golden Rules',
    },
    summary: {
      en: 'Learn the 3 golden opening habits so your first 10 moves are always strong.',
      ta: 'முதல் 10 நகர்வுகளை வலுவாக விளையாட 3 பொன்னான தொடக்க விதிகளைக் கற்றுக்கொள்ளுங்கள்.',
      thanglish: 'First 10 moves strong-aa vilaiyaada 3 golden opening rules kathukonga.',
    },
    explanation: {
      en: 'Great openings follow three simple principles. First, control the center with a pawn like e4 or d4. Second, develop your Knights and Bishops early before rushing your Queen out. Third, castle early to keep your King tucked safely behind pawns while connecting your Rooks.',
      ta: 'சிறந்த தொடக்க ஆட்டத்திற்கு மூன்று எளிய விதிகள் உள்ளன. முதலாவதாக, e4 அல்லது d4 போன்ற சிப்பாய் நகர்வு மூலம் மையத்தைக் கட்டுப்படுத்துங்கள். இரண்டாவதாக, ராணியை அவசரமாக வெளியே கொண்டு வருவதற்கு முன் குதிரைகளையும் அமைச்சர்களையும் வளர்த்தெடுங்கள். மூன்றாவதாக, விரைவில் Castling செய்து அரசனைப் பாதுகாப்பாக வையுங்கள்.',
      thanglish: 'Strong opening-ku 3 simple rules follow pannunga. 1) e4 or d4 maadhiri center pawns push pannunga. 2) Queen-ah seekiram veliya kondu varaama first Knights & Bishops develop pannunga. 3) Early-aa castle panni King-ah safe-aa vechikonga.',
    },
    steps: {
      en: [
        'Control the center squares (e4, d4, e5, d5).',
        'Develop Knights and Bishops before bringing out the Queen.',
        'Avoid moving the same piece twice without a good reason.',
        'Castle early to protect your King.',
      ],
      ta: [
        'மையக் கட்டங்களை (e4, d4, e5, d5) கட்டுப்படுத்துங்கள்.',
        'ராணிக்கு முன்பு குதிரை மற்றும் அமைச்சர்களை வெளியே கொண்டு வாருங்கள்.',
        'காரணமின்றி ஒரே காயை மீண்டும் மீண்டும் நகர்த்த வேண்டாம்.',
        'விரைவில் Castling செய்து அரசனைப் பாதுகாக்கவும்.',
      ],
      thanglish: [
        'Center squares (e4, d4, e5, d5) control pannunga.',
        'Queen-ku munnadi Knights & Bishops develop pannunga.',
        'Reason illama orey piece-ah rendu vaati move pannadhinga.',
        'Seekiram castle panni King-ah safe pannunga.',
      ],
    },
    presets: [
      {
        id: 'ideal-opening',
        label: 'Ideal Opening Position',
        fen: 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQ1RK1 w - - 6 5',
        goal: {
          en: 'Both sides developed pieces to the center and castled safely — a textbook opening!',
          ta: 'இரு பக்கமும் மையத்திற்குக் காய்களைக் கொண்டுவந்து பாதுகாப்பாக Castling செய்துள்ளன!',
          thanglish: 'Rendu side-um center pieces develop panni castle pannirukaanga — perfect opening!',
        },
      },
    ],
    quiz: [
      {
        id: 'start-q1',
        question: {
          en: 'Which pieces should you usually develop first?',
          ta: 'பொதுவாக எந்தக் காய்களை முதலில் வெளியே கொண்டு வர வேண்டும்?',
          thanglish: 'Normally endha pieces-ah first develop pannanum?',
        },
        options: [
          { id: 'nb', text: { en: 'Knights and Bishops', ta: 'குதிரைகள் மற்றும் அமைச்சர்கள்', thanglish: 'Knights & Bishops' } },
          { id: 'q', text: { en: 'Queen immediately', ta: 'உடனடியாக ராணி', thanglish: 'Queen udane' } },
          { id: 'edge', text: { en: 'Edge pawns (a & h)', ta: 'ஓர சிப்பாய்கள் (a & h)', thanglish: 'Corner pawns (a & h)' } },
        ],
        correctOptionId: 'nb',
        explanation: {
          en: 'Developing Knights and Bishops first controls the center and prepares early castling.',
          ta: 'குதிரை, அமைச்சர்களை முதலில் வளர்த்தெடுப்பது மையக் கட்டுப்பாட்டிற்கும் Castling-க்கும் உதவும்.',
          thanglish: 'Knights & Bishops first develop pannaa center control + early castling easy aagum.',
        },
      },
    ],
  },
  {
    id: 'strategy',
    number: 7,
    level: 'Basic Player',
    title: {
      en: 'Basic Chess Strategies',
      ta: 'அடிப்படை சதுரங்க உத்திகள்',
      thanglish: 'Basic Strategy — Smart-aa Plan Pannalam',
    },
    summary: {
      en: 'Build simple plans: piece activity, pawn structure, king safety, and counting attackers vs defenders.',
      ta: 'எளிய திட்டங்களை உருவாக்குங்கள்: காய் சுறுசுறுப்பு, சிப்பாய் அமைப்பு, அரசன் பாதுகாப்பு மற்றும் தாக்குதல்-பாதுகாப்பு கணக்கீடு.',
      thanglish: 'Simple plans: active pieces, pawn structure, king safety, attackers vs defenders count.',
    },
    explanation: {
      en: 'Strategy is your overall plan when there is no instant capture or checkmate. Keep your pieces active on open files and diagonals rather than trapped behind your own pawns. Always check how many pieces attack a square versus how many defend it. Finally, protect your pawns so they work together in chains instead of getting isolated and captured.',
      ta: 'உடனடி செக்மேட் இல்லாதபோது நாம் உருவாக்கும் நீண்ட காலத் திட்டமே உத்தி (Strategy). உங்கள் காய்களைத் திறந்த வரிசைகளிலும் மூலைவிட்டங்களிலும் சுறுசுறுப்பாக வையுங்கள். ஒரு கட்டத்தை எத்தனை காய்கள் தாக்குகின்றன, எத்தனை பாதுகாக்கின்றன என்பதை எப்போதும் எண்ணுங்கள்.',
      thanglish: 'Immediate capture or mate illadha nerathula podra long-term plan dhaan Strategy. Unga pieces-ah active-aa open files & diagonals-la vechikonga. Oru square-ah ethanai pieces attack pannudhu vs defend pannudhu nu eppovum count pannunga.',
    },
    steps: {
      en: [
        'Ask: "What is my opponent threatening right now?"',
        'Improve your least active piece.',
        'Count attackers vs defenders before trading pieces.',
        'Keep your pawns connected in diagonal chains.',
      ],
      ta: [
        'கேளுங்கள்: "எதிரி இப்போது என்ன மிரட்டல் விடுக்கிறான்?"',
        'குறைவாகச் செயல்படும் உங்கள் காயை சிறந்த கட்டத்திற்கு நகர்த்துங்கள்.',
        'காய்களை மாற்றும் முன் தாக்குவோர் மற்றும் பாதுகாப்போரின் எண்ணிக்கையைக் கணக்கிடுங்கள்.',
        'சிப்பாய்களை ஒன்றோடொன்று பாதுகாக்கும் வகையில் வையுங்கள்.',
      ],
      thanglish: [
        'Kelunga: "Opponent ippo enna threaten panraan?"',
        'Summa irukkura unga piece-ah active square-ku kondu vaanga.',
        'Trade panradhuku munnadi attackers vs defenders count pannunga.',
        'Pawns-ah chain maadhiri connect panni defend pannunga.',
      ],
    },
    presets: [
      {
        id: 'rook-open-file',
        label: 'Active Rook on Open File',
        fen: '3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1',
        goal: {
          en: 'Notice how both Rooks fight for the open d-file!',
          ta: 'இரு யானைகளும் திறந்த d-வரிசையைக் கட்டுப்படுத்தப் போட்டியிடுவதைக் கவனியுங்கள்!',
          thanglish: 'Rendu Rooks-um open d-file control panna fight panradha paarunga!',
        },
      },
    ],
    quiz: [
      {
        id: 'strat-q1',
        question: {
          en: 'Before every move, what is the smartest first question to ask?',
          ta: 'ஒவ்வொரு நகர்விற்கும் முன் கேட்க வேண்டிய சிறந்த முதல் கேள்வி எது?',
          thanglish: 'Ovvoru move-kum munnadi kekka vendiya smartest question edhu?',
        },
        options: [
          { id: 'threat', text: { en: 'What is my opponent threatening?', ta: 'எதிரி என்ன மிரட்டுகிறான்?', thanglish: 'Opponent enna threaten panraan?' } },
          { id: 'fast', text: { en: 'How fast can I move?', ta: 'எவ்வளவு வேகமாக நகரலாம்?', thanglish: 'Evvalavu fast-aa move panradhu?' } },
        ],
        correctOptionId: 'threat',
        explanation: {
          en: 'Checking your opponent’s threats prevents accidental blunders and free pieces.',
          ta: 'எதிரியின் மிரட்டலைக் கவனிப்பது பெரிய தவறுகளைத் தவிர்க்க உதவுகிறது.',
          thanglish: 'Opponent threat-ah check pannaa blunder & free piece loss avoid pannalam.',
        },
      },
    ],
  },
  {
    id: 'tactics',
    number: 8,
    level: 'Intermediate',
    title: {
      en: 'Beginner Chess Tactics',
      ta: 'ஆரம்ப நிலை சதுரங்கத் தந்திரங்கள்',
      thanglish: 'Tactics — Fork, Pin & Skewer',
    },
    summary: {
      en: 'Spot game-winning patterns: the Fork, the Pin, and the Skewer.',
      ta: 'ஆட்டத்தை வெல்லும் முக்கிய தந்திரங்களைக் கண்டறியுங்கள்: Fork, Pin, மற்றும் Skewer.',
      thanglish: 'Game win panna mukkiyamana tactics kathukonga: Fork, Pin, and Skewer.',
    },
    explanation: {
      en: 'Tactics are short, sharp move sequences that win material or checkmate. A Fork happens when one piece (especially a Knight!) attacks two valuable targets at the same time. A Pin freezes an enemy piece because moving it would expose a more valuable piece behind it. A Skewer is the reverse of a pin: you attack a high-value piece (like the King), forcing it to move so you can capture the piece hiding behind it.',
      ta: 'தந்திரங்கள் (Tactics) என்பது குறைந்த நகர்வுகளில் காய்களை வெல்லும் அல்லது செக்மேட் செய்யும் வழிகள். Fork என்பது ஒரே காயால் இரண்டு முக்கிய காய்களை ஒரே நேரத்தில் தாக்குவது. Pin என்பது பின்னால் உள்ள மதிப்புமிக்க காயைப் பாதுகாக்க முன்னால் உள்ள காயை நகர விடாமல் கட்டிப்போடுவது. Skewer என்பது அதிக மதிப்புள்ள காயைத் தாக்கி நகரச் செய்து பின்னால் உள்ள காயை வெட்டுவது.',
      thanglish: 'Tactics na short moves-la material win panradhu or mate panradhu. Fork = ore piece rendu valuable pieces-ah ore time-la attack panradhu (Knight fork super deadly!). Pin = oru piece move panna pinnadi irukkura King/Queen maattikum. Skewer = King/Queen-ah first attack panni move panna vechu pinnadi irukkura piece-ah edukkaradhu.',
    },
    steps: {
      en: [
        'Fork: One piece attacks two targets simultaneously (e.g., Knight attacks King & Rook).',
        'Pin: An attacked piece cannot move safely because a King or Queen sits behind it.',
        'Skewer: Attack the valuable piece in front to win the piece behind it.',
      ],
      ta: [
        'Fork: ஒரே காய் இரண்டு இலக்குகளை ஒரே நேரத்தில் தாக்கும்.',
        'Pin: பின்னால் அரசன்/ராணி இருப்பதால் முன்னால் உள்ள காய் நகர முடியாது.',
        'Skewer: முன்னால் உள்ள பெரிய காயை நகரச் செய்து பின்னால் உள்ள காயை வெட்டுவது.',
      ],
      thanglish: [
        'Fork: Ore piece rendu targets-ah attack pannum (ex: Knight attacks King & Rook).',
        'Pin: Pinnadi King/Queen irukkuradhala munnadi irukkura piece move aaga mudiyadhu.',
        'Skewer: Valuable piece-ah first check panni pinnadi irukkura piece-ah eduppom.',
      ],
    },
    presets: [
      {
        id: 'knight-fork',
        label: 'Play a Royal Knight Fork',
        fen: 'r3k3/8/3N4/8/8/8/8/4K3 b - - 0 1',
        goal: {
          en: 'White’s Knight on d6 just forked BOTH the Black King (e8) and Rook (a8)!',
          ta: 'd6 குதிரை கருப்பு அரசனையும் (e8) யானையையும் (a8) ஒரே நேரத்தில் Fork செய்துள்ளது!',
          thanglish: 'd6 Knight Black King (e8) & Rook (a8) rendaiyum ore time-la fork pannirukku!',
        },
      },
      {
        id: 'bishop-pin',
        label: 'See a Pin in Action',
        fen: '6k1/8/4r3/8/8/1B6/8/4K3 b - - 0 1',
        goal: {
          en: 'Absolute pin! Click the Black Rook on e6 — it has 0 legal moves because White’s Bishop on b3 pins it to the Black King on g8.',
          ta: 'முழுமையான Pin! e6-ல் உள்ள கருப்பு யானையைத் தொடுங்கள் — b3 அமைச்சர் அதை g8 அரசனோடு கட்டிப்போட்டுள்ளதால் நகரவே முடியாது!',
          thanglish: 'Absolute pin! e6 Black Rook-ah click pannunga — b3 Bishop adha g8 King-oda pin pannirukkuradhala 0 legal moves!',
        },
      },
    ],
    quiz: [
      {
        id: 'tac-q1',
        question: {
          en: 'What is it called when one Knight attacks both the King and Rook at once?',
          ta: 'ஒரு குதிரை அரசனையும் யானையையும் ஒரே நேரத்தில் தாக்குவது என்னவென்று அழைக்கப்படும்?',
          thanglish: 'Oru Knight King & Rook rendaiyum ore time-la attack pannaa adhuku enna per?',
        },
        options: [
          { id: 'fork', text: { en: 'Fork', ta: 'Fork (இரட்டைத் தாக்குதல்)', thanglish: 'Fork' } },
          { id: 'castle', text: { en: 'Castling', ta: 'Castling', thanglish: 'Castling' } },
          { id: 'draw', text: { en: 'Stalemate', ta: 'Stalemate', thanglish: 'Stalemate' } },
        ],
        correctOptionId: 'fork',
        explanation: {
          en: 'Attacking two valuable pieces at the same time is a Fork!',
          ta: 'இரண்டு முக்கிய காய்களை ஒரே நேரத்தில் தாக்குவது Fork ஆகும்.',
          thanglish: 'Rendu valuable pieces-ah ore time-la attack panradhu dhaan Fork!',
        },
      },
    ],
  },
  {
    id: 'endings',
    number: 9,
    level: 'Intermediate',
    title: {
      en: 'Check, Checkmate, Stalemate and Draw',
      ta: 'செக், செக்மேட், ஸ்டேல்மேட் மற்றும் சமநிலை',
      thanglish: 'Check, Checkmate, Stalemate & Draw Difference',
    },
    summary: {
      en: 'Master the exact difference between escaping check, winning by checkmate, and drawing by stalemate.',
      ta: 'செக்கிலிருந்து தப்பிப்பது, செக்மேட் மூலம் வெல்வது, மற்றும் ஸ்டேல்மேட் சமநிலை ஆகியவற்றின் வேறுபாட்டை அறிக.',
      thanglish: 'Check, Checkmate, Stalemate & Draw — idhu ellathukum irukkura clear difference kathukonga.',
    },
    explanation: {
      en: 'When your King is under direct attack, you are in Check — you must respond immediately by moving the King, blocking the attack, or capturing the attacker. If none of those three escapes exist, it is Checkmate and the game ends. Stalemate looks similar but the player to move is NOT in check and still has no legal moves — that ends the game in a Draw! Draws also happen by mutual agreement, insufficient material (like King vs King), threefold repetition, or the 50-move rule.',
      ta: 'அரசன் நேரடியாகத் தாக்கப்படும்போது அது "செக்" (Check) எனப்படும். உடனடியாக அரசனை நகர்த்தியோ, தடுத்தோ, தாக்கும் காயை வெட்டியோ தப்பிக்க வேண்டும். இம்மூன்று வழிகளும் இல்லாவிட்டால் அது "செக்மேட்" (Checkmate). அரசன் செக்-ல் இல்லாதபோது எந்த ஒரு சட்டப்பூர்வ நகர்வும் இல்லையென்றால் அது "ஸ்டேல்மேட்" (Stalemate) — ஆட்டம் சமநிலையில் (Draw) முடியும்.',
      thanglish: 'King direct-aa attack aanaa adhu Check — udane King-ah move pannanum, block pannanum, alladhu attacking piece-ah capture pannanum. Idhu moonume mudiyala na Checkmate (game over!). King check-la illa aana endha legal move-um illa na adhu Stalemate — Draw! Draw vera reasons: insufficient material, threefold repetition, 50-move rule, or agreement.',
    },
    steps: {
      en: [
        'Escape Check in 3 ways: Move, Block, or Capture (ABC: Away, Block, Capture).',
        'Checkmate = In check + zero legal moves = Win/Loss.',
        'Stalemate = NOT in check + zero legal moves = Draw.',
      ],
      ta: [
        'செக்கிலிருந்து தப்பிக்க 3 வழிகள்: நகர் (Move), தடு (Block), வெட்டு (Capture).',
        'செக்மேட் = செக் + சட்டப்பூர்வ நகர்வுகள் இல்லை = வெற்றி/தோல்வி.',
        'ஸ்டேல்மேட் = செக் இல்லை + சட்டப்பூர்வ நகர்வுகள் இல்லை = சமநிலை (Draw).',
      ],
      thanglish: [
        'Check escape 3 ways: Move, Block, or Capture.',
        'Checkmate = In check + no legal moves = Win/Loss.',
        'Stalemate = NOT in check + no legal moves = Draw.',
      ],
    },
    presets: [
      {
        id: 'mate-example',
        label: 'Checkmate (Back-Rank)',
        fen: 'R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
        goal: {
          en: 'Black is in check from Ra8 and blocked by its own pawns on f7, g7, h7 — Checkmate!',
          ta: 'கருப்பு அரசன் Ra8 செக்-ல் உள்ளது; சொந்த சிப்பாய்களால் தப்பிக்க முடியவில்லை — செக்மேட்!',
          thanglish: 'Ra8 check + own pawns block = Checkmate! No legal move left.',
        },
      },
      {
        id: 'stalemate-example',
        label: 'Stalemate (Draw!)',
        fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
        goal: {
          en: 'Black to move: the King is NOT in check, yet every square around it is attacked. That is Stalemate — a Draw!',
          ta: 'கருப்பு முறை: அரசன் செக்-ல் இல்லை, ஆனால் நகர இடமில்லை. இது Stalemate (சமநிலை)!',
          thanglish: 'Black to move: King check-la illa, aana legal move zero. Idhu Stalemate — Draw!',
        },
      },
    ],
    quiz: [
      {
        id: 'end-q1',
        question: {
          en: 'Black is NOT in check, has no legal moves, and it is Black’s turn. What is the result?',
          ta: 'கருப்பு அரசன் செக்-ல் இல்லை, ஆனால் சட்டப்பூர்வ நகர்வுகள் எதுவும் இல்லை. முடிவு என்ன?',
          thanglish: 'Black check-la illa, aana endha legal move-um illa. Result enna?',
        },
        options: [
          { id: 'mate', text: { en: 'White wins by checkmate', ta: 'செக்மேட் மூலம் வெள்ளை வெற்றி', thanglish: 'White checkmate win' } },
          { id: 'stale', text: { en: 'Draw by stalemate', ta: 'ஸ்டேல்மேட் சமநிலை', thanglish: 'Draw by stalemate' } },
        ],
        correctOptionId: 'stale',
        explanation: {
          en: 'Zero legal moves when NOT in check is always a Draw by stalemate.',
          ta: 'செக் இல்லாதபோது நகர்வுகள் இல்லையென்றால் அது எப்போதும் ஸ்டேல்மேட் சமநிலைதான்.',
          thanglish: 'Check illama no legal moves irundhaa adhu always Stalemate Draw!',
        },
      },
    ],
  },
  {
    id: 'first-game',
    number: 10,
    level: 'Intermediate',
    title: {
      en: 'Play Your First Guided Chess Game',
      ta: 'உங்கள் முதல் வழிகாட்டப்பட்ட சதுரங்க ஆட்டம்',
      thanglish: 'Play Your First Guided Chess Game',
    },
    summary: {
      en: 'Step through a complete 7-move game with simple coaching, check/checkmate explanations, and free legal play afterward.',
      ta: 'எளிய விளக்கங்களுடன் 7-நகர்வு கொண்ட முழு ஆட்டத்தைப் பார்த்து, பிறகு சுதந்திரமாக விளையாடிப் பழகுங்கள்.',
      thanglish: 'Simple explanation-oda 7-move full game paathutu, apram free legal play try pannunga!',
    },
    explanation: {
      en: 'Now put everything together! In this guided game, White opens the center, develops the Bishop toward f7, and finishes with Scholar’s Mate after a common beginner mistake. Use Back, Next, and Restart to review every move — or click Free Play at any time to experiment with real legal chess moves!',
      ta: 'இப்போது கற்ற அனைத்தையும் இணைத்து விளையாடுங்கள்! வெள்ளை மையத்தைத் திறந்து, அமைச்சரை f7 நோக்கி வளர்த்து, ஆரம்ப நிலைத் தவறுக்குப் பிறகு செக்மேட் செய்வதைக் காண்போம். Back, Next, Restart மூலம் நகர்வுகளைப் பார்த்துவிட்டு Free Play மூலம் நீங்களே விளையாடுங்கள்!',
      thanglish: 'Ippo kathukitta ellathaiyum combine panni oru real game paapom! Back, Next, Restart use panni ovvoru move-aiyum purinjukonga — apram Free Play click panni neengale real legal moves vilaiyaadunga!',
    },
    steps: {
      en: [
        'Use Next to walk through each legal move and read the coaching note.',
        'Watch how turn order switches between White and Black.',
        'Spot the checkmate at move 4. Qxf7#.',
        'Click "Free Legal Play" to keep playing your own moves on the board!',
      ],
      ta: [
        'Next அழுத்தி ஒவ்வொரு நகர்வையும் விளக்கத்துடன் பாருங்கள்.',
        'வெள்ளை, கருப்பு என முறை மாறுவதைக் கவனியுங்கள்.',
        '4. Qxf7# செக்மேட்டைப் புரிந்துகொள்ளுங்கள்.',
        'Free Legal Play அழுத்தி நீங்களே சுதந்திரமாக நகர்வுகளை விளையாடுங்கள்!',
      ],
      thanglish: [
        'Next click panni ovvoru legal move + coaching explanation paarunga.',
        'Turn White -> Black eppadi maarudhu nu observe pannunga.',
        '4. Qxf7# checkmate eppadi nadakkudhu nu paarunga.',
        'Free Legal Play click panni neengale board-la vilaiyaadunga!',
      ],
    },
    presets: [],
    isGuidedGame: true,
    quiz: [
      {
        id: 'fg-q1',
        question: {
          en: 'In 4. Qxf7#, why could the Black King NOT capture White’s Queen on f7?',
          ta: '4. Qxf7# நகர்வில் கருப்பு அரசனால் ஏன் ராணியை வெட்ட முடியவில்லை?',
          thanglish: '4. Qxf7# move-la Black King yen Queen-ah capture panna mudiyala?',
        },
        options: [
          { id: 'bc4', text: { en: 'White’s Bishop on c4 protects the Queen', ta: 'c4 அமைச்சர் ராணியைப் பாதுகாக்கிறது', thanglish: 'c4 Bishop Queen-ah protect pannudhu' } },
          { id: 'rule', text: { en: 'Kings can never capture Queens', ta: 'அரசன் ராணியை வெட்டக் கூடாது', thanglish: 'King Queen-ah eppovum capture panna koodadhu' } },
        ],
        correctOptionId: 'bc4',
        explanation: {
          en: 'The King cannot move into check, and White’s Bishop on c4 guards the f7 square.',
          ta: 'c4-ல் உள்ள வெள்ளை அமைச்சர் f7 கட்டத்தைப் பாதுகாப்பதால் அரசன் வெட்டினால் செக் ஆகும்.',
          thanglish: 'c4 Bishop f7 square-ah guard pannudhu — King capture panna check-ku pogum, so illegal!',
        },
      },
    ],
  },
];

export const DAILY_BEGINNER_PUZZLES: BeginnerPuzzle[] = [
  {
    id: 'puz-scholars',
    title: 'Scholar’s Mate Finish',
    theme: 'Mate in 1',
    fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
    acceptedMovesSan: ['Qxf7#'],
    prompt: {
      en: 'White to move: find the checkmate in 1 move!',
      ta: 'வெள்ளை முறை: 1 நகர்வில் செக்மேட் செய்யுங்கள்!',
      thanglish: 'White to move: 1 move-la checkmate kandupidinga!',
    },
    hint: {
      en: 'Your Queen and Bishop both attack the weak f7 pawn.',
      ta: 'ராணியும் அமைச்சரும் பலவீனமான f7 சிப்பாயை இணைந்து தாக்குகின்றன.',
      thanglish: 'Unga Queen & Bishop rendume f7 pawn-ah aim pannudhu.',
    },
    solutionExplanation: {
      en: 'Qxf7# delivers checkmate because the c4 Bishop protects the Queen.',
      ta: 'Qxf7# செக்மேட் ஆகும் — c4 அமைச்சர் ராணியைப் பாதுகாக்கிறது.',
      thanglish: 'Qxf7# checkmate! c4 Bishop Queen-ah protect pannudhu.',
    },
  },
  {
    id: 'puz-fools',
    title: 'Fool’s Mate Pattern',
    theme: 'Mate in 1',
    fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2',
    acceptedMovesSan: ['Qh4#'],
    prompt: {
      en: 'Black to move: punish White’s weakened king diagonal in 1 move.',
      ta: 'கருப்பு முறை: 1 நகர்வில் செக்மேட் செய்யுங்கள்.',
      thanglish: 'Black to move: White-oda open king diagonal-la mate pannunga!',
    },
    hint: {
      en: 'Bring the Black Queen along the open diagonal to h4.',
      ta: 'கருப்பு ராணியை h4-க்கு கொண்டு செல்லுங்கள்.',
      thanglish: 'Black Queen-ah h4-ku kondu vaanga.',
    },
    solutionExplanation: {
      en: 'Qh4# wins immediately because White cannot block or capture the Queen.',
      ta: 'Qh4# உடனடி செக்மேட் — தடுக்கவோ வெட்டவோ முடியாது.',
      thanglish: 'Qh4# immediate checkmate — block/capture option illa.',
    },
  },
  {
    id: 'puz-back-rank-r',
    title: 'Rook Back-Rank Mate',
    theme: 'Back-Rank Mate',
    fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    acceptedMovesSan: ['Ra8#'],
    prompt: {
      en: 'White to move: deliver checkmate on the back rank!',
      ta: 'வெள்ளை முறை: கடைசி வரிசையில் செக்மேட் செய்யுங்கள்!',
      thanglish: 'White to move: 8th rank-la back-rank mate pannunga!',
    },
    hint: {
      en: 'Slide your Rook straight up to the 8th rank.',
      ta: 'உங்கள் யானையை நேராக 8-ஆம் வரிசைக்கு நகர்த்துங்கள்.',
      thanglish: 'Rook-ah straight-aa 8th rank-ku slide pannunga.',
    },
    solutionExplanation: {
      en: 'Ra8# traps the Black King behind its own three pawns.',
      ta: 'Ra8# கருப்பு அரசனை அதன் சொந்த சிப்பாய்களுக்குப் பின்னால் சிக்க வைக்கிறது.',
      thanglish: 'Ra8# Black King-ah adhodha own pawns pinnadi trap pannudhu.',
    },
  },
  {
    id: 'puz-queen-mate',
    title: 'King + Queen Checkmate',
    theme: 'Basic Mate',
    fen: '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',
    acceptedMovesSan: ['Qg7#', 'Qf8#'],
    prompt: {
      en: 'White to move: checkmate the Black King in 1 move (avoid stalemate!).',
      ta: 'வெள்ளை முறை: 1 நகர்வில் செக்மேட் செய்யுங்கள் (ஸ்டேல்மேட்டை தவிர்க்கவும்!).',
      thanglish: 'White to move: 1 move-la mate pannunga (stalemate avoid pannunga!).',
    },
    hint: {
      en: 'Bring your Queen close to check the King while protected by your King on g6.',
      ta: 'g6 அரசனின் பாதுகாப்புடன் ராணியை g7 அல்லது f8-க்கு நகர்த்துங்கள்.',
      thanglish: 'g6 King support-oda Queen-ah g7 or f8 move pannunga.',
    },
    solutionExplanation: {
      en: 'Qg7# (or Qf8#) is checkmate because the King on g6 cuts off all escape squares.',
      ta: 'Qg7# அல்லது Qf8# செக்மேட் ஆகும்!',
      thanglish: 'Qg7# or Qf8# — g6 King support-oda clean checkmate!',
    },
  },
  {
    id: 'puz-back-rank-q',
    title: 'Queen Corridor Mate',
    theme: 'Back-Rank Mate',
    fen: '6k1/5ppp/8/8/8/8/1Q3PPP/6K1 w - - 0 1',
    acceptedMovesSan: ['Qb8#'],
    prompt: {
      en: 'White to move: trap the Black King in 1 move!',
      ta: 'வெள்ளை முறை: 1 நகர்வில் கருப்பு அரசனை செக்மேட் செய்யுங்கள்!',
      thanglish: 'White to move: 1 move-la back-rank mate kandupidinga!',
    },
    hint: {
      en: 'Take the Queen straight up the b-file to the 8th rank.',
      ta: 'ராணியை b-வரிசையில் நேராக 8-ஆம் வரிசைக்கு நகர்த்துங்கள்.',
      thanglish: 'Queen-ah b-file vazhiya straight-aa b8-ku eduthutu ponga.',
    },
    solutionExplanation: {
      en: 'Qb8# delivers checkmate along the back rank.',
      ta: 'Qb8# கடைசி வரிசையில் செக்மேட் செய்கிறது.',
      thanglish: 'Qb8# clean back-rank checkmate!',
    },
  },
  {
    id: 'puz-smothered',
    title: 'Smothered Mate',
    theme: 'Knight Mate',
    fen: '6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1',
    acceptedMovesSan: ['Nf7#'],
    prompt: {
      en: 'White to move: deliver a famous Knight checkmate!',
      ta: 'வெள்ளை முறை: பிரபலமான குதிரை செக்மேட்டைச் செய்யுங்கள்!',
      thanglish: 'White to move: Knight smothered mate kandupidinga!',
    },
    hint: {
      en: 'The Black King is completely boxed in by its own Rook and pawns.',
      ta: 'கருப்பு அரசன் தன் சொந்த யானை மற்றும் சிப்பாய்களால் அடைபட்டுள்ளது.',
      thanglish: 'Black King own Rook & pawns naduvula box aagirukku.',
    },
    solutionExplanation: {
      en: 'Nf7# is checkmate — the King cannot move and nothing can capture the Knight!',
      ta: 'Nf7# செக்மேட் — அரசன் நகர முடியாது, குதிரையை வெட்டவும் முடியாது!',
      thanglish: 'Nf7# smothered mate — escape illa, capture panna piece-um illa!',
    },
  },
  {
    id: 'puz-re8',
    title: 'Open E-File Mate',
    theme: 'Back-Rank Mate',
    fen: '6k1/5ppp/8/8/8/5N2/5PPP/4R1K1 w - - 0 1',
    acceptedMovesSan: ['Re8#'],
    prompt: {
      en: 'White to move: use the open e-file to checkmate Black!',
      ta: 'வெள்ளை முறை: திறந்த e-வரிசையைப் பயன்படுத்தி செக்மேட் செய்யுங்கள்!',
      thanglish: 'White to move: open e-file use panni checkmate pannunga!',
    },
    hint: {
      en: 'Slide your Rook all the way up the e-file.',
      ta: 'உங்கள் யானையை e-வரிசையில் கடைசி கட்டத்திற்கு நகர்த்துங்கள்.',
      thanglish: 'Rook-ah straight-aa e8-ku slide pannunga.',
    },
    solutionExplanation: {
      en: 'Re8# is checkmate — Black’s pawns trap its own King on the back rank.',
      ta: 'Re8# செக்மேட் — கருப்பு சிப்பாய்கள் தன் அரசனையே தடுக்கின்றன.',
      thanglish: 'Re8# checkmate — Black pawns-ey King-ku block aagiduchu!',
    },
  },
];

export function getTodaysPuzzleIndex(): number {
  const now = new Date();
  const start = new Date(now.getFullYear(), 0, 0);
  const diffDays = Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
  return Math.abs(diffDays) % DAILY_BEGINNER_PUZZLES.length;
}

export const CHESS_GLOSSARY: GlossaryItem[] = [
  {
    term: 'Check',
    category: 'Rules',
    definition: {
      en: 'A direct attack on a player’s King. Must be escaped immediately.',
      ta: 'அரசனின் மீதான நேரடித் தாக்குதல்; உடனடியாகத் தப்பிக்க வேண்டும்.',
      thanglish: 'King mela direct attack — udane move/block/capture pannanum.',
    },
  },
  {
    term: 'Checkmate',
    category: 'Rules',
    definition: {
      en: 'Check with no legal way to escape. Ends the game immediately.',
      ta: 'தப்பிக்க வழியில்லாத செக்; ஆட்டம் உடனே முடிந்துவிடும்.',
      thanglish: 'Escape vazhi illadha check — game over!',
    },
  },
  {
    term: 'Stalemate',
    category: 'Rules',
    definition: {
      en: 'No legal moves when NOT in check. Results in a draw.',
      ta: 'செக் இல்லாமல் நகர்வுகள் இல்லையென்றால் சமநிலை (Draw).',
      thanglish: 'Check illa aana legal move zero — Draw!',
    },
  },
  {
    term: 'Castling',
    category: 'Rules',
    definition: {
      en: 'A special one-time move moving King 2 squares toward a Rook and jumping the Rook over.',
      ta: 'அரசனைப் பாதுகாத்து யானையைக் களமிறக்கும் சிறப்பு ஒருமுறை நகர்வு.',
      thanglish: 'King-ah safe panni Rook-ah active aakkura special move.',
    },
  },
  {
    term: 'En Passant',
    category: 'Rules',
    definition: {
      en: 'Capturing an enemy pawn diagonally right after it leaps 2 squares beside your pawn.',
      ta: 'எதிரி சிப்பாய் 2 கட்டம் தாண்டி வரும்போது உடனே வெட்டும் சிறப்பு விதி.',
      thanglish: 'Enemy pawn 2 squares jump pannina udane diagonal capture panradhu.',
    },
  },
  {
    term: 'Promotion',
    category: 'Rules',
    definition: {
      en: 'Transforming a pawn into a Queen, Rook, Bishop, or Knight upon reaching the last rank.',
      ta: 'கடைசி வரிசையை அடையும் சிப்பாயை ராணி/யானை/அமைச்சர்/குதிரையாக மாற்றுதல்.',
      thanglish: 'Pawn 8th rank reach aanaa new piece-aa upgrade aaguradhu.',
    },
  },
  {
    term: 'File',
    category: 'Board',
    definition: {
      en: 'A vertical column of 8 squares labeled with letters a through h.',
      ta: 'a முதல் h வரை பெயரிடப்பட்ட செங்குத்து வரிசை.',
      thanglish: 'a to h vertical column.',
    },
  },
  {
    term: 'Rank',
    category: 'Board',
    definition: {
      en: 'A horizontal row of 8 squares numbered 1 through 8.',
      ta: '1 முதல் 8 வரை எண்ணிடப்பட்ட கிடைமட்ட வரிசை.',
      thanglish: '1 to 8 horizontal row.',
    },
  },
  {
    term: 'Center',
    category: 'Board',
    definition: {
      en: 'The four middle squares (d4, e4, d5, e5) crucial for controlling the board.',
      ta: 'பலகையின் நடுவில் உள்ள முக்கியமான d4, e4, d5, e5 கட்டங்கள்.',
      thanglish: 'd4, e4, d5, e5 — board control-oda main center squares.',
    },
  },
  {
    term: 'Fork',
    category: 'Tactics',
    definition: {
      en: 'Attacking two or more enemy pieces at the same time with a single piece.',
      ta: 'ஒரே காயால் இரண்டு அல்லது மேற்பட்ட காய்களை ஒரே நேரத்தில் தாக்குதல்.',
      thanglish: 'Ore piece-la rendu or more pieces attack panradhu.',
    },
  },
  {
    term: 'Pin',
    category: 'Tactics',
    definition: {
      en: 'Trapping a piece in place because moving it exposes a more valuable piece behind it.',
      ta: 'பின்னால் உள்ள பெரிய காயைப் பாதுகாக்க முன்னால் உள்ள காய் நகர முடியாமல் இருப்பது.',
      thanglish: 'Pinnadi valuable piece irukkuradhala munnadi piece move panna mudiyadhu.',
    },
  },
  {
    term: 'Skewer',
    category: 'Tactics',
    definition: {
      en: 'Attacking a valuable piece in front to force it away and capture a piece behind it.',
      ta: 'முன்னால் உள்ள பெரிய காயைத் தாக்கி நகர்த்தி பின்னால் உள்ள காயை வெட்டுதல்.',
      thanglish: 'Front valuable piece-ah chase panni pinnadi irukkura piece eduppom.',
    },
  },
  {
    term: 'Development',
    category: 'Strategy',
    definition: {
      en: 'Bringing Knights and Bishops off the back rank into active central squares early.',
      ta: 'குதிரை, அமைச்சர்களை தொடக்கத்திலேயே மையக் கட்டங்களுக்குக் கொண்டு வருவது.',
      thanglish: 'Opening-la Knights & Bishops veliya active squares-ku kondu varadhu.',
    },
  },
  {
    term: 'Blunder',
    category: 'Strategy',
    definition: {
      en: 'A serious mistake that hangs a piece or allows checkmate.',
      ta: 'காயை இழக்கவோ செக்மேட் ஆகவோ வழிவகுக்கும் பெரிய தவறு.',
      thanglish: 'Free piece or checkmate kudukkura periya mistake.',
    },
  },
  {
    term: 'Minor Piece',
    category: 'Pieces',
    definition: {
      en: 'Knights and Bishops (each worth approximately 3 points).',
      ta: 'குதிரை மற்றும் அமைச்சர் (தலா 3 புள்ளிகள்).',
      thanglish: 'Knight & Bishop (3 points each).',
    },
  },
  {
    term: 'Major Piece',
    category: 'Pieces',
    definition: {
      en: 'Rooks (5 points) and Queens (9 points).',
      ta: 'யானை (5 புள்ளிகள்) மற்றும் ராணி (9 புள்ளிகள்).',
      thanglish: 'Rook (5 points) & Queen (9 points).',
    },
  },
];

export function computeLearningPath(completedCount: number): 'Beginner' | 'Basic Player' | 'Intermediate' {
  if (completedCount >= 8) return 'Intermediate';
  if (completedCount >= 4) return 'Basic Player';
  return 'Beginner';
}

export function computeBasicsBadges(params: {
  completedLessonIds: string[];
  quizScores: Record<string, number>;
  solvedPuzzleIds: string[];
}): BasicsBadge[] {
  const completed = new Set(params.completedLessonIds);
  const scoreValues = Object.values(params.quizScores);
  const perfectQuizCount = scoreValues.filter((s) => s === 100).length;

  return [
    {
      id: 'first-step',
      title: 'First Step',
      description: 'Complete your very first Chess Basics lesson.',
      requirementLabel: '1 lesson completed',
      unlocked: completed.size >= 1,
    },
    {
      id: 'piece-master',
      title: 'Piece Master',
      description: 'Complete the Board, Pieces, and Movement lessons.',
      requirementLabel: 'Lessons 2, 3 & 4 done',
      unlocked: completed.has('board') && completed.has('pieces') && completed.has('movement'),
    },
    {
      id: 'rules-pro',
      title: 'Special Rules Pro',
      description: 'Finish Castling, En Passant, Promotion & Ending rules.',
      requirementLabel: 'Lessons 5 & 9 done',
      unlocked: completed.has('special-rules') && completed.has('endings'),
    },
    {
      id: 'quiz-ace',
      title: 'Quiz Ace',
      description: 'Score 100% on at least 3 lesson quizzes.',
      requirementLabel: `${perfectQuizCount}/3 perfect quizzes`,
      unlocked: perfectQuizCount >= 3,
    },
    {
      id: 'puzzle-solver',
      title: 'Daily Solver',
      description: 'Solve at least 1 beginner chess puzzle.',
      requirementLabel: `${params.solvedPuzzleIds.length} puzzle(s) solved`,
      unlocked: params.solvedPuzzleIds.length >= 1,
    },
    {
      id: 'graduate',
      title: 'Academy Graduate',
      description: 'Complete all 10 Chess Basics lessons including the Guided Game.',
      requirementLabel: `${completed.size}/10 lessons completed`,
      unlocked: completed.size >= 10,
    },
  ];
}
