'use strict';

// Underground sequence: scene lengths in bars and the phosphor persistence (seconds)
// each scene wants. Named here, not inline, so the playlist reads as a storyboard.
const UNDERGROUND_SCENES = [
    { bars: 8, tau: 0.10 },   // DESCENT  - POV down a service tunnel toward the club
    { bars: 6, tau: 0.30 },   // SIGNAL   - oscilloscope trace on a CRT graticule
    { bars: 6, tau: 0.80 },   // CONCRETE - brutalist tiles igniting on the beat
    { bars: 4, tau: 0.12 },   // HAZARD   - converging warning chevrons behind a shutter
    { bars: 6, tau: 0.35 },   // DATAFALL - terminal columns dripping down the wall
    { bars: 8, tau: 0.45 }    // SUB      - a slow liquid-light surface carried by the bass
];
const UNDERGROUND_TOTAL_BARS = 38;

// Warehouse shapes: which programs the wall may pick at each energy band. Indices into the
// program chain in patternWarehouse(). Low energy keeps to slow, large moves; high energy
// brings in the programs that hit on every beat.
const WAREHOUSE_PROGRAMS = {
    low:  [0, 5, 2, 7],        // bars, scan, rings, radar
    mid:  [0, 1, 2, 3, 4, 6],  // + blocks, slats, diamonds, checker
    high: [1, 3, 4, 6, 0, 7]   // blocks, slats, diamonds, checker, bars, radar
};
// A flash is a rise and fall of the wall's light. Photosensitivity guidance caps these at
// three per second; the governor refuses any closer than this, whatever the music does.
const WAREHOUSE_MIN_FLASH_GAP = 0.40;

const NON_DJ_NAME_WORDS = new Set([
    'set', 'mix', 'podcast', 'episode', 'ep', 'vol', 'volume', 'part', 'pt',
    'live', 'stream', 'radio', 'show', 'session', 'sessions', 'recording',
    'track', 'audio', 'music', 'club', 'night', 'edition', 'special', 'guest',
    'official', 'promo', 'preview', 'free', 'download', 'untitled', 'unknown',
    'soundcloud', 'broadcast', 'host', 'resident', 'colourizon', 'mixtape',
    'b2b', 'vs', 'feat', 'ft', 'presents', 'recorded', 'studio', 'festival',
    'boiler', 'room', 'cercle', 'essential', 'hor', 'berlin', 'amsterdam', 'london', 'ibiza',
    'house', 'techno', 'trance', 'progressive', 'deep', 'melodic', 'underground', 'intro', 'outro'
]);

const KNOWN_FEMALE_DJS = new Set([
    'MISS MELERA', 'CHARLOTTE DE WITTE', 'AMELIE LENS', 'PEGGY GOU', 'NINA KRAVIZ',
    'PAULA TEMPLE', 'HELENA HAUFF', 'ELLEN ALLIEN', 'THE BLACK MADONNA', 'BLESSED MADONNA',
    'HONEY DIJON', 'MAYA JANE COLES', 'NORA EN PURE', 'ALISON WONDERLAND', 'REZZ',
    'CLOZEE', 'TOKIMONSTA', 'ANNA', 'SAMA ABDULHADI', 'ANETHA', 'SPFDJ', 'VTSS',
    'INDIRA PAGANOTTO', 'SARA LANDRY', 'LILLY PALMER', 'DEBORAH DE LUCA', 'ANFISSA LETYAGO',
    'GIORGIA ANGIULI', 'CHLOE CAILLET', 'LP GIOBBI', 'JAYDA G', 'OCTO OCTA', 'ERIS DREW',
    'AVALON EMERSON', 'COURTESY', 'NASTIA', 'DARIA KOLOSOVA', 'MONIKA KRUSE',
    'NICOLE MOUDABER', 'IDA ENGBERG', 'SONJA MOONEAR', 'TINI', 'MARGARET DYGAS',
    'CASSY', 'HEIDI', 'ANNIE MAC', 'B TRAITS', 'KORNELIA BINICEWICZ', 'DJ MARCELLE',
    'MARCELLE', 'ELLEN', 'MISSMELERA'
]);

const KNOWN_MALE_DJS = new Set([
    'HERNAN CATTANEO', 'NICK WARREN', 'JOHN DIGWEED', 'SASHA', 'SASHA & JOHN DIGWEED',
    'GUY J', 'GUY MANTZUR', 'KINK', 'CARL COX', 'RICHIE HAWTIN', 'SVEN VATH', 'ADAM BEYER',
    'BORIS BREJCHA', 'SOLOMUN', 'MACEO PLEX', 'DIXON', 'BEN KLOCK', 'MARCEL DETTMANN',
    'RODHAD', 'DAX J', 'I HATE MODELS', 'REINIER ZONNEVELD', 'JORIS VOORN', 'PATRICE BAUMEL',
    'EELKE KLEIJN', 'SEBASTIEN LEGER', 'TIM GREEN', 'LEE BURRIDGE', 'BLACK COFFEE',
    'RAMPUE', 'BEN BOHMER', 'LANE 8', 'YOTTO', 'LUTTRELL', 'MARSH', 'SPENCER BROWN',
    'JEREMY OLANDER', 'CRISTOPH', 'ERIC PRYDZ', 'CIREZ D', 'PRYDA', 'DEADMAU5', 'TESTPILOT',
    'FOUR TET', 'FLOATING POINTS', 'BONOBO', 'CARIBOU', 'DAPHNI', 'JAMIE XX',
    'JOY ORBISON', 'BEN UFO', 'PEARSON SOUND', 'PALMS TRAX', 'HUNEE', 'ANTAL',
    'MOTOR CITY DRUM ENSEMBLE', 'DANILO PLESSOW', 'GILLES PETERSON', 'FATBOY SLIM',
    'PAUL OAKENFOLD', 'PAUL VAN DYK', 'TIESTO', 'ARMIN VAN BUUREN', 'FERRY CORSTEN',
    'PETE TONG', 'DANNY TENAGLIA', 'LAURENT GARNIER', 'JEFF MILLS', 'ROBERT HOOD',
    'DERRICK MAY', 'KEVIN SAUNDERSON', 'JUAN ATKINS', 'MOODYMANN', 'THEO PARRISH',
    'KERRI CHANDLER', 'LOUIE VEGA', 'FRANKIE KNUCKLES', 'LARRY HEARD', 'RICARDO VILLALOBOS',
    'LUCIANO', 'LOCO DICE', 'MARCO CAROLA', 'PACO OSUNA', 'JAMIE JONES', 'SETH TROXLER',
    'GREEN VELVET', 'CLAUDE VONSTROKE', 'FISHER', 'CHRIS LAKE', 'DOM DOLLA', 'JOHN SUMMIT',
    'FRED AGAIN', 'SKRILLEX', 'DIPLO', 'CALVIN HARRIS', 'DAVID GUETTA', 'MARTIN GARRIX',
    'AFROJACK', 'HARDWELL', 'OLIVER HELDENS', 'HI LO', 'DON DIABLO', 'NICKY ROMERO',
    'STEVE AOKI', 'ZEDD', 'PORTER ROBINSON', 'MADEON', 'ILLENIUM', 'FLUME', 'KAYTRANADA',
    'STEPHAN BODZIN', 'MAX COOPER', 'JON HOPKINS', 'RIVAL CONSOLES', 'CHRISTIAN LOFFLER',
    'JAN BLOMQVIST', 'MONOLINK', 'WORAKLS', 'NTO', 'JOACHIM PASTOR', 'EINMUSIK',
    'SEBASTIAN MULLAERT', 'MATHEW JONSON', 'CHRIS LIEBING', 'LEN FAKI', 'SAM PAGANINI',
    'ENRICO SANGIULIANO', 'JOSEPH CAPRIATI', 'ILARIO ALICANTE', 'ALAN FITZPATRICK',
    'HOT SINCE 82', 'PATRICK TOPPING', 'MICHAEL BIBI', 'PAWSA', 'DENNIS CRUZ', 'CUARTERO',
    'HECTOR COUTO', 'DARIUS SYROSSIAN', 'LOW STEPPA', 'SONNY FODERA', 'MK', 'MARC KINCHEN',
    'DUKE DUMONT', 'PURPLE DISCO MACHINE', 'FOLAMOUR', 'DJ KOZE', 'DJ TENNIS', 'DJ SEINFELD',
    'DJ BORING', 'DJ EZ', 'DJ SHADOW', 'DJ HARVEY', 'DJ NOBU', 'DJ STINGRAY', 'DJ BONE',
    'DJ SNEAK', 'DJ PIERRE', 'DJ MARKY', 'DJ HYPE', 'DJ HAZARD'
]);

const FEMALE_FIRST_NAMES = new Set([
    'MISS', 'MS', 'MRS', 'LADY', 'QUEEN', 'SISTER',
    'ALICE', 'ALINA', 'ALISON', 'AMANDA', 'AMBER', 'AMELIA', 'AMELIE', 'AMY', 'ANA', 'ANASTASIA',
    'ANETHA', 'ANFISSA', 'ANGELA', 'ANNA', 'ANNE', 'ANNIE', 'ARIA', 'ARIANA', 'ASHLEY',
    'ASTRID', 'AUDREY', 'AURORA', 'AVA', 'AVALON', 'BEATRICE', 'BELLA', 'BIANCA', 'BRENDA', 'CAMILA',
    'CARLA', 'CARMEN', 'CAROLINA', 'CAROLINE', 'CASSANDRA', 'CASSY', 'CATHERINE', 'CECILIA',
    'CELINE', 'CHANTAL', 'CHARLOTTE', 'CHLOE', 'CHRISTINA', 'CLAIRE', 'CLARA', 'CLAUDIA',
    'DAISY', 'DANIELA', 'DAPHNE', 'DARIA', 'DEBORAH', 'DIANA', 'DONNA', 'ELENA', 'ELISA',
    'ELISABETH', 'ELIZABETH', 'ELLA', 'ELLEN', 'ELODIE', 'ELSA', 'EMILIA', 'EMILY', 'EMMA',
    'ERICA', 'ERIKA', 'ERIN', 'ERIS', 'ESTHER', 'EVA', 'EVELYN', 'FATIMA', 'FIONA', 'FLORA',
    'FRANCESCA', 'FREYA', 'GABRIELA', 'GABRIELLE', 'GEMMA', 'GEORGIA', 'GIORGIA', 'GISELLE',
    'GIULIA', 'GRACE', 'GRETA', 'HANNAH', 'HAZEL', 'HEATHER', 'HEIDI', 'HELEN', 'HELENA',
    'HOLLY', 'HONEY', 'IDA', 'INDIRA', 'INES', 'INGRID', 'IRENE', 'IRIS', 'ISABEL', 'ISABELLA',
    'ISABELLE', 'ISLA', 'IVY', 'JADE', 'JASMINE', 'JAYDA', 'JENNIFER', 'JESSICA', 'JOANNA',
    'JOHANNA', 'JULIA', 'JULIANA', 'JULIE', 'JULIETTE', 'KAREN', 'KARINA', 'KATE', 'KATHERINE',
    'KATIA', 'KATIE', 'KATJA', 'KATRINA', 'KELLY', 'KIARA', 'KIRSTEN', 'KLARA', 'KORNELIA',
    'KRISTINA', 'LANA', 'LARA', 'LAURA', 'LAUREN', 'LAYLA', 'LEA', 'LEAH', 'LEILA', 'LENA',
    'LEONIE', 'LETICIA', 'LIA', 'LIANA', 'LILIANA', 'LILLY', 'LILY', 'LINDA', 'LISA', 'LIVIA',
    'LOLA', 'LORENA', 'LOUISE', 'LUCIA', 'LUCILLE', 'LUCY', 'LUNA', 'LYDIA', 'MADELINE',
    'MAIA', 'MAJA', 'MARGARET', 'MARIA', 'MARIANA', 'MARIE', 'MARINA', 'MARION', 'MARTA',
    'MARTHA', 'MARTINA', 'MARY', 'MATILDA', 'MAYA', 'MEGAN', 'MELANIE', 'MELERA', 'MELISSA',
    'MIA', 'MICHELLE', 'MILA', 'MIRIAM', 'MOLLY', 'MONICA', 'MONIKA', 'NADIA', 'NADINE',
    'NAOMI', 'NATALIA', 'NATALIE', 'NATASHA', 'NASTIA', 'NICOLE', 'NINA', 'NOEMI', 'NORA',
    'OLGA', 'OLIVIA', 'PAOLA', 'PATRICIA', 'PAULA', 'PAULINA', 'PAULINE', 'PEGGY', 'PENELOPE',
    'PETRA', 'PHOEBE', 'RACHEL', 'REBECCA', 'REGINA', 'RENATA', 'RITA', 'ROSA', 'ROSALIE',
    'ROSE', 'ROXANNE', 'RUBY', 'RUTH', 'SABRINA', 'SALLY', 'SAMA', 'SAMANTHA', 'SANDRA',
    'SARA', 'SARAH', 'SCARLETT', 'SELINA', 'SERENA', 'SHARON', 'SIENNA', 'SILVIA', 'SIMONA',
    'SOFIA', 'SONIA', 'SONJA', 'SOPHIA', 'SOPHIE', 'STELLA', 'STEPHANIE', 'SUSAN', 'SUZANNE',
    'SYLVIA', 'TAMARA', 'TANIA', 'TATIANA', 'TERESA', 'TESSA', 'TIFFANY', 'TINA', 'VALENTINA',
    'VALERIE', 'VANESSA', 'VERA', 'VERONICA', 'VICTORIA', 'VIOLET', 'VIRGINIA', 'VIVIAN',
    'WENDY', 'YASMIN', 'YVONNE', 'ZARA', 'ZOE', 'ZOEY'
]);

const MALE_FIRST_NAMES = new Set([
    'MR', 'SIR', 'LORD', 'KING', 'BROTHER', 'FATHER',
    'AARON', 'ADAM', 'ADRIAN', 'ALAN', 'ALBERT', 'ALEJANDRO', 'ALESSANDRO', 'ALEXANDER',
    'ALFONSO', 'ALFRED', 'ANDRE', 'ANDREAS', 'ANDRES', 'ANDREW', 'ANGELO', 'ANTHONY',
    'ANTON', 'ANTONIO', 'ARMIN', 'ARTHUR', 'AUSTIN', 'AXEL', 'BART', 'BEN', 'BENJAMIN',
    'BERNARD', 'BILLY', 'BOB', 'BOBBY', 'BORIS', 'BRAD', 'BRADLEY', 'BRANDON', 'BRIAN',
    'BRUCE', 'BRUNO', 'BRYAN', 'CALVIN', 'CARL', 'CARLOS', 'CESAR', 'CHARLES', 'CHRIS',
    'CHRISTIAN', 'CHRISTOPHER', 'CLAUDE', 'COLIN', 'CONNOR', 'CRAIG', 'CRISTIAN', 'DAMIAN',
    'DAN', 'DANIEL', 'DANILO', 'DANNY', 'DARIO', 'DARIUS', 'DARREN', 'DAVE', 'DAVID',
    'DEAN', 'DENIS', 'DENNIS', 'DEREK', 'DERRICK', 'DIEGO', 'DIMITRI', 'DIRK', 'DOMINIC',
    'DOMINIK', 'DONALD', 'DOUGLAS', 'DUKE', 'DYLAN', 'EDDIE', 'EDGAR', 'EDMUND', 'EDUARDO',
    'EDWARD', 'EDWIN', 'EELKE', 'ELI', 'ELIAS', 'EMIL', 'EMILIO', 'EMMANUEL', 'ENRICO',
    'ENRIQUE', 'ERIC', 'ERIK', 'ERNEST', 'ESTEBAN', 'ETHAN', 'EUGENE', 'EVAN', 'FABIAN',
    'FABIO', 'FEDERICO', 'FELIX', 'FERNANDO', 'FERRY', 'FILIP', 'FLORIAN', 'FRANCESCO',
    'FRANCIS', 'FRANCISCO', 'FRANCO', 'FRANK', 'FRANKIE', 'FRED', 'FREDDIE', 'FREDERIK',
    'GABRIEL', 'GARY', 'GAVIN', 'GEORGE', 'GERALD', 'GERARD', 'GIANLUCA', 'GILBERT',
    'GILLES', 'GIOVANNI', 'GLENN', 'GORDON', 'GRAHAM', 'GRANT', 'GREG', 'GREGORY',
    'GUILLERMO', 'GUSTAV', 'GUSTAVO', 'GUY', 'HANS', 'HAROLD', 'HARRY', 'HARVEY',
    'HECTOR', 'HEINRICH', 'HENRIK', 'HENRY', 'HERBERT', 'HERNAN', 'HUGO', 'IAN',
    'IGOR', 'ILARIO', 'ISAAC', 'IVAN', 'JACK', 'JACOB', 'JAKE', 'JAMES', 'JAMIE',
    'JAN', 'JARED', 'JASON', 'JAVIER', 'JAY', 'JEAN', 'JEFF', 'JEFFREY', 'JEREMY',
    'JEROME', 'JERRY', 'JESSE', 'JIM', 'JIMMY', 'JOACHIM', 'JOAO', 'JOAQUIN', 'JOE',
    'JOEL', 'JOHAN', 'JOHANN', 'JOHANNES', 'JOHN', 'JOHNNY', 'JON', 'JONAS', 'JONATHAN',
    'JORDAN', 'JORDI', 'JORGE', 'JORIS', 'JOSE', 'JOSEPH', 'JOSH', 'JOSHUA', 'JUAN',
    'JULIAN', 'JULIO', 'JUSTIN', 'KAI', 'KARL', 'KEITH', 'KEN', 'KENNETH', 'KEVIN',
    'KIERAN', 'KLAUS', 'KURT', 'KYLE', 'LANCE', 'LARRY', 'LARS', 'LAURENCE', 'LAURENT',
    'LAWRENCE', 'LEE', 'LEN', 'LEO', 'LEON', 'LEONARDO', 'LEWIS', 'LIAM', 'LIONEL',
    'LLOYD', 'LOGAN', 'LORENZO', 'LOU', 'LOUIE', 'LOUIS', 'LUCA', 'LUCAS', 'LUCIANO',
    'LUIS', 'LUKAS', 'LUKE', 'MAGNUS', 'MANUEL', 'MARC', 'MARCEL', 'MARCELO', 'MARCO',
    'MARCOS', 'MARCUS', 'MARIO', 'MARIUS', 'MARK', 'MARKUS', 'MARTIN', 'MARVIN',
    'MATEO', 'MATHEW', 'MATHIAS', 'MATT', 'MATTEO', 'MATTHEW', 'MATTHIAS', 'MAURICE',
    'MAX', 'MAXIM', 'MAXIMILIAN', 'MICHAEL', 'MICHEL', 'MIGUEL', 'MIKE', 'MILAN',
    'MILES', 'MITCHELL', 'MORITZ', 'NATHAN', 'NEIL', 'NELSON', 'NICHOLAS', 'NICK',
    'NICKY', 'NICO', 'NICOLAS', 'NIGEL', 'NIKLAS', 'NIKOLAI', 'NILS', 'NOAH', 'NORMAN',
    'OLAF', 'OLIVER', 'OLIVIER', 'OMAR', 'OSCAR', 'OSKAR', 'OTTO', 'OWEN', 'PABLO',
    'PACO', 'PAOLO', 'PASCAL', 'PATRICE', 'PATRICK', 'PAUL', 'PEDRO', 'PER', 'PETE',
    'PETER', 'PHIL', 'PHILIP', 'PHILIPP', 'PHILIPPE', 'PIERRE', 'QUENTIN', 'RAFAEL',
    'RALF', 'RALPH', 'RAMON', 'RAUL', 'RAY', 'RAYMOND', 'REINIER', 'RENE', 'RICARDO',
    'ULRICH', 'VICTOR', 'VINCENT', 'VLADIMIR', 'WALTER', 'WARREN', 'WAYNE', 'WERNER',
    'WESLEY', 'WILLIAM', 'WILLY', 'WOLFGANG', 'XAVIER', 'YANN', 'YANNICK', 'YVES', 'ZACHARY',
    'RICHARD', 'RICHIE', 'RICK', 'RICKY', 'ROB', 'ROBERT', 'ROBERTO', 'ROBIN', 'RODRIGO',
    'ROGER', 'ROLAND', 'ROMAN', 'RON', 'RONALD', 'ROSS', 'ROY', 'RUBEN', 'RUDOLF',
    'RUSSELL', 'RYAN', 'SAM', 'SAMUEL', 'SANDER', 'SANTIAGO', 'SCOTT', 'SEAN',
    'SEBASTIAN', 'SEBASTIEN', 'SERGE', 'SERGEI', 'SERGIO', 'SETH', 'SHANE', 'SHAUN',
    'SIMON', 'SONNY', 'SPENCER', 'STAN', 'STANLEY', 'STEFAN', 'STEPHAN', 'STEPHEN',
    'STEVE', 'STEVEN', 'STUART', 'SVEN', 'THEO', 'THEODOR', 'THOMAS', 'TIJS', 'TIM',
    'TIMOTHY', 'TOBIAS', 'TODD', 'TOM', 'TOMAS', 'TOMMY', 'TONY', 'TRAVIS', 'TREVOR',
    'TRISTAN', 'TROY', 'TYLER'
]);

class LEDPatternMethods {
    /**
     * Helper method to update LED panel emissive colors
     * Reduces code duplication across pattern methods
     * PERFORMANCE: Uses direct color assignment when possible, avoids scale() for common values
     */
    updateLEDPanel(panel, color, brightness) {
        const c = panel.colorBuffer || (panel.colorBuffer = new BABYLON.Color3());
        // Per-frame kick/hi-hat lift, set once by updateLEDWall(). Emissive may exceed 1
        // on purpose: the wall's bloom turns the overshoot into the kick flash.
        const lift = this._ledLift || 1;
        if (brightness <= 0) {
            c.r = 0; c.g = 0; c.b = 0;
        } else if (brightness >= 0.99 && lift === 1) {
            c.r = color.r; c.g = color.g; c.b = color.b;
        } else {
            const k = brightness * lift;
            c.r = color.r * k;
            c.g = color.g * k;
            c.b = color.b * k;
        }
        panel.material.emissiveColor = c;
    }

    /**
     * Resolve an accent-aware tone anchored to the show's active wall colour (`baseColor`)
     * instead of drifting into unrelated rainbows. Honours `ledMonochrome`, `colorLockActive`,
     * and `ledMulti` (`ledAccentColor`) with zero per-frame allocations.
     */
    _resolveLedTone(baseColor, index, crest, out) {
        const hot = Math.max(0, crest || 0);
        if (this.ledMonochrome) {
            const w = Math.min(1, 0.84 + hot * 0.22);
            out.r = w; out.g = w; out.b = w;
            return out;
        }
        const base = baseColor || this._ledColor;
        if (this.colorLockActive || !base) {
            const c = base || { r: 1, g: 1, b: 1 };
            const glow = hot * 0.28;
            out.r = Math.min(1, c.r + glow);
            out.g = Math.min(1, c.g + glow);
            out.b = Math.min(1, c.b + glow);
            return out;
        }
        if (this.ledMulti && this.ledAccentColor) {
            const alt = (index & 1) === 1 ? this.ledAccentColor : base;
            const mix = (index % 3 === 2) ? 0.35 : 0;
            const r0 = alt.r * (1 - mix) + base.r * mix;
            const g0 = alt.g * (1 - mix) + base.g * mix;
            const b0 = alt.b * (1 - mix) + base.b * mix;
            const glow = hot * 0.34;
            out.r = Math.min(1, r0 + glow);
            out.g = Math.min(1, g0 + glow);
            out.b = Math.min(1, b0 + glow);
            return out;
        }
        const shimmer = this._getOrBuildHuePalette('shimmer', 64)[((index * 9) & 63)];
        const blend = 0.16;
        const glow = hot * 0.30;
        out.r = Math.min(1, base.r * (1 - blend) + shimmer.r * blend + glow);
        out.g = Math.min(1, base.g * (1 - blend) + shimmer.g * blend + glow);
        out.b = Math.min(1, base.b * (1 - blend) + shimmer.b * blend + glow);
        return out;
    }

    _writeLedAccum(panel, r, g, b) {
        const buf = panel.colorBuffer || (panel.colorBuffer = new BABYLON.Color3());
        if (r < 0.015 && g < 0.015 && b < 0.015) {
            buf.r = 0; buf.g = 0; buf.b = 0;
            panel.material.emissiveColor = buf;
            return;
        }
        const lift = this._ledLift || 1;
        buf.r = Math.min(1.35, r * lift);
        buf.g = Math.min(1.35, g * lift);
        buf.b = Math.min(1.35, b * lift);
        panel.material.emissiveColor = buf;
    }

    // === IMMERSIVE DANCE CLUB PATTERNS ===

    /**
     * patternHypnoticSpiral — Architectural Horizon & Monolith Gates (replaces the old rainbow spiral).
     *
     * Sweeping symmetric vertical light pillars, receding cathedral chevrons, and a bass-reactive
     * horizon pulse rendered in the show's active palette (`color` + hot white core) rather than a
     * multi-colored rainbow wheel. Keeps the method name at slot [0] for saved-preset compatibility.
     */
    patternHypnoticSpiral(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const halfW = Math.max(1, centerX);
        const halfH = Math.max(1, centerY);

        const hasAudio = !!(audioData && audioData.hasAudio);
        const bass = hasAudio ? (audioData.bass || 0) : 0;
        const mid = hasAudio ? (audioData.mid || 0) : 0;

        if (this._spiralBassEnv === undefined) this._spiralBassEnv = 0;
        const k = bass > this._spiralBassEnv ? 0.48 : 0.08;
        this._spiralBassEnv += (bass - this._spiralBassEnv) * k;
        const breath = hasAudio ? this._spiralBassEnv : (0.35 + 0.35 * Math.sin(time * 1.4));

        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const baseColor = color || this.cachedColors.cyan;

        // Traveling architectural gates expanding symmetrically from the stage center outward along the curve
        const gateTravel = time * (2.2 + mid * 1.1);
        const horizonWave = Math.sin(time * 0.9) * 0.22;

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const nx = Math.abs(panel.col - centerX) / halfW; // 0 at center .. 1 at wing tips
            const ny = (panel.row - centerY) / halfH;         // -1 at bottom .. +1 at top

            // 1. Symmetric receding monolith pillars + angled cathedral chevron ribs
            const chevronCoord = nx * 5.5 + Math.abs(ny) * 1.35 - gateTravel;
            const gateBand = Math.pow(Math.max(0, Math.cos(chevronCoord * Math.PI)), 6);

            // 2. Crisp vertical architectural columns breathing on the kick
            const pillarScan = Math.pow(Math.max(0, Math.cos((nx * 9.0 - time * 0.65) * Math.PI)), 10) * (0.35 + breath * 0.65);

            // 3. Glowing horizon line & bass-driven stage foundation
            const horizonDist = Math.abs(ny - horizonWave * (1 - nx * 0.5));
            const horizonGlow = Math.exp(-horizonDist * (5.5 - breath * 2.2)) * (0.45 + breath * 0.55);

            const intensity = Math.min(1.0, gateBand * 0.78 + pillarScan * 0.55 + horizonGlow * 0.68);
            if (intensity < 0.04) {
                this.updateLEDPanel(panel, baseColor, 0);
                continue;
            }

            // Monochromatic show palette with crisp white-hot core on peak crests (zero rainbow wheel)
            const hotCore = Math.max(0, intensity - 0.68) * (0.65 + breath * 0.55);
            tone.r = Math.min(1, baseColor.r + hotCore);
            tone.g = Math.min(1, baseColor.g + hotCore);
            tone.b = Math.min(1, baseColor.b + hotCore);
            this.updateLEDPanel(panel, tone, intensity);
        }
    }

    // ──────────────────────────────────────────────────────────────────────
    // Shared helper for the "shapes growing outward" hypnotic family.
    // Maintains a small ring-buffer of expanding "shapes" with staggered
    // birth times so a new one is always being born while older ones are
    // still expanding & fading. Result: an endless, perfectly looping pulse
    // that the eye can lock onto for minutes.
    //
    //   key       — unique string per pattern (separate state per pattern)
    //   time      — current time
    //   spawnRate — seconds between births
    //   maxAge    — seconds a shape lives before it's recycled
    //   slots     — how many concurrent shapes
    //   onSpawn   — optional fn(shape) to assign extra props (e.g. position)
    // Returns the array of {birth, age, life, hue} entries (sorted oldest→newest).
    // ──────────────────────────────────────────────────────────────────────
    _ensureExpandingShapes(key, time, spawnRate, maxAge, slots, onSpawn) {
        if (!this._expandingShapes) this._expandingShapes = {};
        let state = this._expandingShapes[key];
        if (!state || time < state.lastSpawn - maxAge * 2) {
            state = { shapes: [], lastSpawn: -spawnRate, hueCursor: 0, serial: 0 };
            // Pre-stagger initial births so we don't start with an empty wall
            for (let i = 0; i < slots; i++) {
                const shape = {
                    birth: time - (i * spawnRate),
                    life: maxAge,
                    hue: (i * (360 / slots)) % 360,
                    serial: state.serial++,
                    x: 0, y: 0
                };
                if (onSpawn) onSpawn(shape, i);
                state.shapes.push(shape);
            }
            state.lastSpawn = time - spawnRate * 0.5;
            this._expandingShapes[key] = state;
        }
        // Guard against large clock jumps so the while loop stays O(slots)
        if (time - state.lastSpawn > spawnRate * (slots + 2)) {
            state.lastSpawn = time - spawnRate * slots;
        }
        // Spawn new shapes when due, recycling the oldest slot
        while (time - state.lastSpawn >= spawnRate) {
            state.lastSpawn += spawnRate;
            // Find oldest shape (smallest birth)
            let oldestIdx = 0;
            for (let i = 1; i < state.shapes.length; i++) {
                if (state.shapes[i].birth < state.shapes[oldestIdx].birth) oldestIdx = i;
            }
            const shape = state.shapes[oldestIdx];
            shape.birth = state.lastSpawn;
            shape.life = maxAge;
            shape.serial = state.serial++;
            state.hueCursor = (state.hueCursor + 47) % 360;
            shape.hue = state.hueCursor;
            if (onSpawn) onSpawn(shape, oldestIdx);
        }
        // Update ages
        for (let i = 0; i < state.shapes.length; i++) {
            state.shapes[i].age = time - state.shapes[i].birth;
        }
        return state.shapes;
    }

    /**
     * patternConcentricRings — endless rings rippling outward across the full curved arc
     * in true physical 1:1 tile proportions and the show's active palette harmony.
     */
    patternConcentricRings(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : (cols / rows) * 0.48;

        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = 3.8 + bass * 2.4;

        const shapes = this._ensureExpandingShapes('rings', time, 0.62, 3.6, 6);
        const ringWidth = 0.95;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const dist = Math.sqrt(dx * dx + dy * dy);

            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const radius = s.age * expandSpeed;
                const offset = Math.abs(dist - radius);
                if (offset > ringWidth) continue;
                const tBand = 1.0 - offset / ringWidth;
                const band = tBand * tBand * (3 - 2 * tBand);
                const lifeFade = Math.pow(1.0 - (s.age / s.life), 0.85);
                const intensity = band * lifeFade;
                if (intensity < 0.015) continue;
                this._resolveLedTone(color, s.serial ?? i, band * band * lifeFade, tone);
                r += tone.r * intensity;
                g += tone.g * intensity;
                b += tone.b * intensity;
            }
            this._writeLedAccum(panel, r, g, b);
        }
    }

    /**
     * patternNestedSquares — crisp architectural frames blooming across all 72 columns
     * without vertical squashing, respecting monochrome, colour-lock, and multi-tone cues.
     */
    patternNestedSquares(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : (cols / rows) * 0.48;

        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = 3.4 + bass * 2.2;

        const shapes = this._ensureExpandingShapes('squares', time, 0.72, 3.8, 5);
        const lineWidth = 0.88;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const dx = Math.abs(panel.col - centerX) * layoutScale;
            const dy = Math.abs(panel.row - centerY) * tileAspect;
            const dist = Math.max(dx, dy);

            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const radius = s.age * expandSpeed;
                const offset = Math.abs(dist - radius);
                if (offset > lineWidth) continue;
                const tBand = 1.0 - offset / lineWidth;
                const band = tBand * tBand * (3 - 2 * tBand);
                const cornerAccent = 1.0 + 0.18 * Math.max(0, 1.0 - Math.abs(dx - dy));
                const lifeFade = Math.pow(1.0 - (s.age / s.life), 0.85);
                const intensity = band * lifeFade * cornerAccent;
                if (intensity < 0.015) continue;
                this._resolveLedTone(color, s.serial ?? i, band * band * lifeFade, tone);
                r += tone.r * intensity;
                g += tone.g * intensity;
                b += tone.b * intensity;
            }
            this._writeLedAccum(panel, r, g, b);
        }
    }

    /**
     * patternMandalaBloom — deterministic radial lotus petals opening across the full curved wall
     * in physical proportions, harmonised with the show's active colour palette.
     */
    patternMandalaBloom(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : 1.0;

        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const shapes = this._ensureExpandingShapes('mandala', time, 1.6, 4.6, 3, (s, i) => {
            const seed = (s.serial ?? i) + 1;
            const h = (((seed * 2654435761) >>> 0) % 1000) / 1000;
            s.petals = [6, 8, 10][seed % 3];
            s.spin = (seed % 2 === 0 ? 1 : -1) * (0.28 + h * 0.28);
        });
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const expandSpeed = 2.6 + bass * 1.4;
        const maxR = Math.hypot(centerX * layoutScale, centerY * tileAspect);

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const theta = Math.atan2(dy, dx);

            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const radius = s.age * expandSpeed;
                if (dist > radius + 1.2) continue;

                const petalRaw = Math.sin(s.petals * theta + s.spin * time);
                const petal = Math.pow(Math.max(0, petalRaw * 0.5 + 0.5), 2.4);
                const radialEdge = Math.exp(-Math.abs(dist - radius * 0.78) * 0.65);
                const lifeFade = Math.pow(1.0 - (s.age / s.life), 0.8);
                const intensity = petal * radialEdge * lifeFade * Math.min(1, radius / Math.max(1, maxR) + 0.35);
                if (intensity < 0.015) continue;
                this._resolveLedTone(color, s.serial ?? i, radialEdge * petal * lifeFade, tone);
                r += tone.r * intensity;
                g += tone.g * intensity;
                b += tone.b * intensity;
            }
            this._writeLedAccum(panel, r, g, b);
        }
    }

    /**
     * patternRippleRain — deterministic circular water-droplet ripples spawning across the wall
     * in true 1:1 physical tile aspect and show-palette harmony.
     */
    patternRippleRain(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const tileAspect = 0.92;

        const shapes = this._ensureExpandingShapes('rain', time, 0.38, 2.6, 9, (s, i) => {
            const seed = ((s.serial ?? i) + 1) | 0;
            const hx = (((seed * 2246822519) >>> 0) % 10000) / 10000;
            const hy = (((seed * 3266489917 + 1013904223) >>> 0) % 10000) / 10000;
            s.x = (0.06 + hx * 0.88) * (cols - 1);
            s.y = (0.10 + hy * 0.80) * (rows - 1);
        });
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = (cols > 28 ? 8.5 : 5.2) + bass * 3.2;
        const ringWidth = cols > 28 ? 1.15 : 0.8;

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const dx = panel.col - s.x;
                const dy = (panel.row - s.y) * tileAspect;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const radius = s.age * expandSpeed;
                const offset = Math.abs(dist - radius);
                if (offset > ringWidth) continue;
                const tBand = 1.0 - offset / ringWidth;
                const band = tBand * tBand * (3 - 2 * tBand);
                const lifeFade = Math.pow(1.0 - (s.age / s.life), 0.85);
                const intensity = band * lifeFade;
                if (intensity < 0.015) continue;
                this._resolveLedTone(color, s.serial ?? i, band * lifeFade, tone);
                r += tone.r * intensity;
                g += tone.g * intensity;
                b += tone.b * intensity;
            }
            this._writeLedAccum(panel, r, g, b);
        }
    }

    // Slow-cycling hue palette shared by the expanding-shape patterns.
    // Rebuilds every ~150ms (cheap) so the colors drift over time.
    _getOrBuildHuePalette(key, n) {
        if (!this._huePalettes) this._huePalettes = {};
        const entry = this._huePalettes[key] || {
            palette: Array.from({ length: n }, () => new BABYLON.Color3()),
            builtAt: -Infinity
        };
        this._huePalettes[key] = entry;
        const now = performance.now();
        if (now - entry.builtAt > 150) {
            const palette = entry.palette;
            const hueBase = (now * 0.02) % 360; // slow drift
            for (let i = 0; i < n; i++) {
                BABYLON.Color3.HSVtoRGBToRef(
                    (hueBase + (i / n) * 360) % 360,
                    1.0,
                    1.0,
                    palette[i]
                );
            }
            entry.builtAt = now;
            return palette;
        }
        return entry.palette;
    }

    patternTunnel(color, time, audioData) {
        // Anti-aliased architectural perspective portal tunnel across the full curved arc
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const halfW = Math.max(1, centerX);
        const halfH = Math.max(1, centerY);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const nx = Math.abs(panel.col - centerX) / halfW;
            const ny = Math.abs(panel.row - centerY) / halfH;
            const frameDist = Math.max(nx, ny * 0.94);
            const depthCoord = 1.65 / Math.max(0.14, frameDist + 0.08);
            const phase = depthCoord * 1.35 + time * 2.4;
            const rib = Math.pow(Math.max(0, Math.cos(phase)), 5.0);
            const portalIndex = Math.floor(phase / (Math.PI * 2)) & 1;
            const diag = Math.exp(-Math.pow(Math.abs(nx - ny), 2) / 0.035) * 0.28;
            const depthShade = Math.min(1.0, 0.22 + frameDist * 0.92);
            const coreGlow = Math.exp(-(nx * nx + ny * ny) / 0.06) * (0.28 + bass * 0.24);
            const brightness = Math.min(1.0, (rib * depthShade + diag * frameDist + coreGlow));
            this._resolveLedTone(color, portalIndex, rib * frameDist, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternKaleidoscope(color, time, audioData) {
        // Anti-aliased folded interference facets scaled cleanly across wide curved walls
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const layoutScale = Math.min(1, 21 / cols);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = Math.abs(panel.col - centerX) * layoutScale;
            const y = Math.abs(panel.row - centerY) * 0.95;
            const u = Math.max(x, y);
            const v = Math.min(x, y);
            const w1 = Math.sin(u * 0.72 - time * 1.55) * Math.cos(v * 0.88 + time * 1.15);
            const w2 = Math.cos((x + y) * 0.52 - time * 1.05);
            const facet = Math.max(0, w1 * 0.68 + w2 * 0.36);
            const brightness = Math.min(1.0, Math.pow(facet, 1.35) * (0.92 + bass * 0.22));
            const bandIdx = (w1 > w2 ? 0 : 1);
            this._resolveLedTone(color, bandIdx, Math.max(0, brightness - 0.55), tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternDNAHelix(color, time, audioData) {
        // Smooth 3D double helix with depth-shaded front/back strands and connecting base-pair rungs
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const turns = cols > 28 ? Math.PI * 6 : Math.PI * 4;
        const sigmaSq = cols > 28 ? 1.55 : 0.95;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const phase = (panel.col / Math.max(1, cols - 1)) * turns - time * 2.1;
            const s = Math.sin(phase);
            const zFront = Math.cos(phase);
            const amp = (rows - 1) * 0.40;
            const midY = (rows - 1) * 0.5;
            const y1 = midY + s * amp;
            const y2 = midY - s * amp;

            const d1 = panel.row - y1;
            const d2 = panel.row - y2;
            const strand1 = Math.exp(-(d1 * d1) / sigmaSq) * (0.62 + 0.38 * Math.max(0, zFront));
            const strand2 = Math.exp(-(d2 * d2) / sigmaSq) * (0.62 + 0.38 * Math.max(0, -zFront));

            const rungMask = Math.pow(Math.max(0, Math.cos(phase * 3)), 10);
            const between = (panel.row >= Math.min(y1, y2) - 0.4 && panel.row <= Math.max(y1, y2) + 0.4) ? 1 : 0;
            const rung = rungMask * between * (0.34 + bass * 0.22);

            const brightness = Math.min(1.0, Math.max(strand1, strand2, rung));
            const strandIdx = strand2 > strand1 ? 1 : 0;
            this._resolveLedTone(color, strandIdx, Math.max(0, brightness - 0.65), tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternInfinityLoop(color, time, audioData) {
        // Continuous 56-sample Lissajous figure-8 ribbon with incandescent comet head across wide walls
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const t = time * 1.85;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const scaleX = cols > 28 ? (cols - 1) * 0.45 : Math.min(cols, rows) * 0.42;
        const scaleY = cols > 28 ? (rows - 1) * 0.72 : scaleX;
        const tube = cols > 28 ? 2.15 : 1.15;
        const tubeSq = tube * tube;
        const cx = (cols - 1) * 0.5;
        const cy = (rows - 1) * 0.5;
        const samples = 56;
        const xs = (this._infinityX && this._infinityX.length === samples) ? this._infinityX : (this._infinityX = new Float32Array(samples));
        const ys = (this._infinityY && this._infinityY.length === samples) ? this._infinityY : (this._infinityY = new Float32Array(samples));
        for (let i = 0; i < samples; i++) {
            const lt = t - i * 0.055;
            const sinLt = Math.sin(lt);
            const denom = 1 + sinLt * sinLt;
            const cosLt = Math.cos(lt);
            xs[i] = cx + (scaleX * cosLt) / denom;
            ys[i] = cy + (scaleY * sinLt * cosLt) / denom;
        }

        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;
        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const pc = panel.col, pr = panel.row;
            let bestBright = 0;
            let bestHead = 0;
            for (let i = 0; i < samples; i++) {
                const dx = pc - xs[i];
                const dy = (pr - ys[i]) * 0.92;
                const dSq = dx * dx + dy * dy;
                if (dSq >= tubeSq) continue;
                const radial = 1.0 - Math.sqrt(dSq) / tube;
                const trailFade = 1.0 - (i / samples) * 0.72;
                const bVal = radial * radial * (3 - 2 * radial) * trailFade;
                if (bVal > bestBright) {
                    bestBright = bVal;
                    bestHead = Math.max(0, 1.0 - i / 10) * radial;
                }
            }
            const brightness = Math.min(1.0, bestBright * (0.94 + bass * 0.18));
            const lobeIdx = pc >= cx ? 0 : 1;
            this._resolveLedTone(color, lobeIdx, bestHead, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternPlasma(color, time, _audioData) {
        // Organic interference plasma routed safely through updateLEDPanel (never mutating cachedColors.black)
        const cols = this.ledCols || 28;
        const scale = cols > 28 ? 0.085 : 0.12;
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());
        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = panel.col * scale;
            const y = panel.row * 0.14;
            const v1 = Math.sin(x + time);
            const v2 = Math.sin(y + time * 0.85);
            const v3 = Math.sin((x + y) * 0.8 + time * 1.1);
            const v4 = Math.sin(Math.sqrt(x * x + y * y) + time * 0.9);
            const val = (v1 + v2 + v3 + v4) * 0.25;
            if (this.ledMonochrome) {
                const lum = Math.sin(val * Math.PI) * 0.45 + 0.55;
                scratch.r = lum; scratch.g = lum; scratch.b = lum;
            } else if (this.colorLockActive && color) {
                const mod = Math.sin(val * Math.PI) * 0.42 + 0.58;
                const hot = Math.max(0, mod - 0.78) * 0.9;
                scratch.r = Math.min(1, color.r * mod + hot);
                scratch.g = Math.min(1, color.g * mod + hot);
                scratch.b = Math.min(1, color.b * mod + hot);
            } else {
                scratch.r = Math.sin(val * Math.PI) * 0.5 + 0.5;
                scratch.g = Math.sin(val * Math.PI + 2) * 0.5 + 0.5;
                scratch.b = Math.sin(val * Math.PI + 4) * 0.5 + 0.5;
            }
            this.updateLEDPanel(panel, scratch, 0.92);
        }
    }

    patternAurora(color, time, _audioData) {
        // Multi-harmonic borealis curtains centered vertically on any wall height (10 or 16 rows)
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerY = (rows - 1) * 0.46;
        const bandHalf = Math.max(2.2, rows * 0.28);
        const xScale = cols > 28 ? 0.11 : 0.20;
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = panel.col;
            const y = panel.row;
            const wave = Math.sin(x * xScale + time * 0.9) * (rows * 0.20)
                + Math.sin(x * xScale * 2.3 - time * 1.45) * (rows * 0.10);
            const dy = y - (centerY + wave);
            // Asymmetric borealis curtain: crisp lower ribbon edge, taller shimmering upper veil
            const normDist = dy >= 0 ? dy / (bandHalf * 1.35) : -dy / (bandHalf * 0.78);
            const curtain = Math.max(0, 1.0 - normDist);
            const shimmer = 0.78 + 0.22 * Math.sin(x * 0.45 + y * 0.35 - time * 2.1);
            const brightness = curtain * curtain * shimmer;
            if (this.ledMonochrome) {
                scratch.r = 0.92; scratch.g = 0.95; scratch.b = 1.0;
            } else if (this.colorLockActive && color) {
                const crest = curtain * 0.22;
                scratch.r = Math.min(1, color.r + crest);
                scratch.g = Math.min(1, color.g + crest);
                scratch.b = Math.min(1, color.b + crest);
            } else {
                const upperViolet = Math.max(0, Math.min(1, dy / Math.max(1, bandHalf)));
                scratch.r = 0.10 + upperViolet * 0.42;
                scratch.g = Math.max(0.12, (1.0 - upperViolet * 0.55) * 0.95);
                scratch.b = 0.78 + upperViolet * 0.22;
            }
            this.updateLEDPanel(panel, scratch, brightness);
        }
    }

    patternRainbowRave(_color, time, _audioData) {
        // Full RGB cycle routed through updateLEDPanel so shared cachedColors.black is never mutated
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 10;
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const hue = ((panel.col / cols + panel.row / rows + time) % 1.0 + 1.0) % 1.0;
            const h = hue * 6;
            const c = 1.0;
            const x = c * (1 - Math.abs(h % 2 - 1));
            if (h < 1) { scratch.r = c; scratch.g = x; scratch.b = 0; }
            else if (h < 2) { scratch.r = x; scratch.g = c; scratch.b = 0; }
            else if (h < 3) { scratch.r = 0; scratch.g = c; scratch.b = x; }
            else if (h < 4) { scratch.r = 0; scratch.g = x; scratch.b = c; }
            else if (h < 5) { scratch.r = x; scratch.g = 0; scratch.b = c; }
            else { scratch.r = c; scratch.g = 0; scratch.b = x; }
            this.updateLEDPanel(panel, scratch, 1.0);
        }
    }

    // === IMMERSIVE PULSATING PATTERNS ===
    
    patternBreathing(color, time, _audioData) {
        // Slow inhale/exhale - meditative pulsing glow
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        
        // Very slow breathing cycle (4 seconds per breath)
        const breathCycle = Math.sin(time * 0.5) * 0.5 + 0.5; // 0 to 1
        
        // Inhale is slower than exhale (realistic breathing)
        const breath = Math.pow(breathCycle, 0.7); // Ease in the exhale
        
        // The colour is the show's (so a harmony or colour lock reaches the wall): dim on
        // the exhale, full on the inhale, with a little white at the top of the breath.
        // It used to paint its own blue-to-red and ignore the colour it was handed.
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const lift = 0.55 + breath * 0.45;
        const white = breath * breath * 0.18;
        tone.r = color.r * lift + white;
        tone.g = color.g * lift + white;
        tone.b = color.b * lift + white;
        
        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            // Gentle radial gradient that expands/contracts with breath
            const centerX = cols / 2;
            const centerY = rows / 2;
            const dist = Math.sqrt(Math.pow(panel.col - centerX, 2) + Math.pow(panel.row - centerY, 2));
            const maxDist = Math.sqrt(centerX * centerX + centerY * centerY);
            
            // Brightness peaks at center and expands outward with breath
            const expandRadius = breath * maxDist * 1.5;
            const brightness = Math.max(0, 1.0 - Math.abs(dist - expandRadius * 0.3) / (3 + breath * 5));
            
            this.updateLEDPanel(panel, tone, brightness * 0.8 + 0.2);
        }
    }
    
    patternShockwave(color, time, audioData) {
        // Concentric shockwave fronts sweeping all the way to the outer wings of wide curved walls
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const tileAspect = cols > 28 ? 0.92 : 1.6;
        const maxSpan = Math.hypot(centerX, centerY * tileAspect) * 1.15;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const waveSpeed = (cols > 28 ? 18 : 13) + bass * 4;
        const ringCount = 4;
        const waveSpacing = maxSpan / ringCount;
        const ringWidth = cols > 28 ? 2.1 : 1.5;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = panel.col - centerX;
            const dy = (panel.row - centerY) * tileAspect;
            const dist = Math.sqrt(dx * dx + dy * dy);

            let brightness = 0;
            let bestRing = 0;
            for (let i = 0; i < ringCount; i++) {
                const wavePos = (time * waveSpeed + i * waveSpacing) % maxSpan;
                const ringDist = Math.abs(dist - wavePos);
                if (ringDist < ringWidth) {
                    const tBand = 1.0 - ringDist / ringWidth;
                    const fade = Math.pow(Math.max(0, 1.0 - wavePos / maxSpan), 0.72);
                    const bVal = tBand * tBand * (3 - 2 * tBand) * fade;
                    if (bVal > brightness) {
                        brightness = bVal;
                        bestRing = i;
                    }
                }
            }
            this._resolveLedTone(color, bestRing, Math.max(0, brightness - 0.55), tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternPulseStar(color, time, audioData) {
        // Radiant multi-point star corona with anti-aliased rays spanning wide curved walls
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : 1.6;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const pulse = Math.sin(time * 3.4) * 0.5 + 0.5;
        const rotation = time * 0.42;
        const numPoints = 6;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const angle = Math.atan2(dy, dx) + rotation;
            const dist = Math.sqrt(dx * dx + dy * dy);

            const lobe = Math.pow((Math.cos(angle * numPoints) + 1) * 0.5, 2.2);
            const subLobe = Math.pow((Math.cos(angle * numPoints * 2 - time * 1.1) + 1) * 0.5, 3.0) * 0.45;
            const innerRadius = 2.2 + pulse * 1.6 + bass * 0.9;
            const outerRadius = 7.4 + pulse * 3.8 + bass * 1.4;
            const starRadius = innerRadius + (outerRadius - innerRadius) * Math.max(lobe, subLobe);

            let brightness = 0;
            if (dist < starRadius) {
                const tRad = 1.0 - dist / starRadius;
                brightness = Math.pow(tRad, 0.78) * (0.62 + pulse * 0.38);
            }
            const core = Math.exp(-(dist * dist) / 4.2) * (0.45 + bass * 0.3);
            brightness = Math.min(1.0, brightness + core);
            this._resolveLedTone(color, lobe > subLobe ? 0 : 1, core, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternRadialPulse(color, time, audioData) {
        // Anti-aliased searchlight corona with full-arc outward pulse rings
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const tileAspect = cols > 28 ? 0.92 : 1.8;
        const maxSpan = Math.hypot(centerX, centerY * tileAspect) * 1.12;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const numRays = 12;
        const rayRotation = time * 0.28;
        const pulseDist = (time * (cols > 28 ? 14 : 8.5)) % maxSpan;
        const pulseWidth = cols > 28 ? 3.2 : 2.0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = panel.col - centerX;
            const dy = (panel.row - centerY) * tileAspect;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const angle = Math.atan2(dy, dx) + rayRotation;

            const rayComb = Math.pow(Math.max(0, Math.cos(angle * numRays * 0.5)), 6.0);
            const pulseDelta = Math.abs(dist - pulseDist);
            const pulseBand = pulseDelta < pulseWidth
                ? (1.0 - pulseDelta / pulseWidth) * Math.max(0.2, 1.0 - pulseDist / maxSpan)
                : 0;
            const core = Math.exp(-(dist * dist) / 5.5);
            const brightness = Math.min(1.0, rayComb * (0.24 + pulseBand * 0.85) + pulseBand * 0.28 + core * (0.85 + bass * 0.2));
            const sector = Math.floor(((angle / (Math.PI * 2)) % 1 + 1) * numRays) & 1;
            this._resolveLedTone(color, sector, core * 0.8 + pulseBand * 0.5, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternWaveCollide(color, time, audioData) {
        // Counter-sweeping vertical light curtains with smooth exponential wake and central radial bloom
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const waveSpeed = cols > 28 ? 16 : 8;
        const halfSpan = centerX + 4;
        const phase = (time * waveSpeed) % (halfSpan * 1.25);
        const leftWave = phase - 2;
        const rightWave = (cols - 1) - (phase - 2);
        const wakeWidth = cols > 28 ? 4.2 : 2.2;
        const leadWidth = cols > 28 ? 1.6 : 1.0;

        const meetDist = Math.abs(leftWave - centerX);
        const impact = Math.exp(-(meetDist * meetDist) / (cols > 28 ? 14 : 6));
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = panel.col;
            const ny = Math.abs(panel.row - centerY) / Math.max(1, centerY);

            const dl = x - leftWave;
            const leftCurtain = dl <= 0
                ? Math.exp(dl / wakeWidth) * 0.78
                : Math.exp(-(dl * dl) / (leadWidth * leadWidth));

            const dr = rightWave - x;
            const rightCurtain = dr <= 0
                ? Math.exp(dr / wakeWidth) * 0.78
                : Math.exp(-(dr * dr) / (leadWidth * leadWidth));

            const centerDx = (x - centerX) / (cols > 28 ? 6.5 : 3.2);
            const splash = impact * Math.exp(-(centerDx * centerDx + ny * ny * 0.55)) * (0.95 + bass * 0.25);
            const curtain = Math.max(leftCurtain, rightCurtain) * (1.0 - ny * 0.22);
            const brightness = Math.min(1.0, Math.max(curtain, splash));
            const sideIdx = rightCurtain > leftCurtain ? 1 : 0;
            this._resolveLedTone(color, sideIdx, splash, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternCellularPulse(color, time, _audioData) {
        // Organic cell-like blobs that pulse and merge
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const wideScale = Math.max(1, cols / 21);
        const yScale = cols > 28 ? (10 / rows) * 2 * wideScale : 2;
        
        // Define 4 cell centers that move slowly
        if (!this._cellularCenters) {
            this._cellularCenters = Array.from({ length: 4 }, () => ({ x: 0, y: 0, pulse: 0 }));
        }
        const cells = this._cellularCenters;
        cells[0].x = cols * 0.25 + Math.sin(time * 0.5) * 3 * wideScale;
        cells[0].y = rows * 0.3 + Math.cos(time * 0.7) * 2;
        cells[1].x = cols * 0.75 + Math.sin(time * 0.6 + 1) * 3 * wideScale;
        cells[1].y = rows * 0.3 + Math.cos(time * 0.5 + 1) * 2;
        cells[2].x = cols * 0.25 + Math.sin(time * 0.4 + 2) * 3 * wideScale;
        cells[2].y = rows * 0.7 + Math.cos(time * 0.8 + 2) * 2;
        cells[3].x = cols * 0.75 + Math.sin(time * 0.7 + 3) * 3 * wideScale;
        cells[3].y = rows * 0.7 + Math.cos(time * 0.6 + 3) * 2;
        for (let i = 0; i < cells.length; i++) {
            cells[i].pulse = Math.sin(time * (3 + i * 0.5)) * 0.5 + 0.5;
        }

        for (let panelIndex = 0; panelIndex < this.ledPanels.length; panelIndex++) {
            const panel = this.ledPanels[panelIndex];
            let totalInfluence = 0;

            // Sum influence from all cells (metaball-like)
            for (let i = 0; i < cells.length; i++) {
                const cell = cells[i];
                const dist = Math.sqrt(Math.pow(panel.col - cell.x, 2) + Math.pow((panel.row - cell.y) * yScale, 2));
                const radius = (3 + cell.pulse * 3) * wideScale;
                if (dist < radius) {
                    totalInfluence += (1.0 - dist / radius) * cell.pulse;
                }
            }

            const brightness = Math.min(1.0, totalInfluence);

            // Shift color based on brightness for organic feel
            if (!panel._cellularColor) panel._cellularColor = new BABYLON.Color3();
            panel._cellularColor.set(
                color.r * (0.7 + brightness * 0.3),
                color.g * (0.5 + brightness * 0.5),
                color.b * (0.8 + brightness * 0.2)
            );

            this.updateLEDPanel(panel, panel._cellularColor, brightness);
        }
    }

    // ──────────────────────────────────────────────────────────────────────
    // UNDERGROUND SEQUENCE
    //
    // A 38-bar "film" for a basement club rather than a screensaver: restrained,
    // industrial, mostly dark, and told in scenes that change on real bar lines
    // (VJDirector's beat grid) instead of a wall-clock timer. It always opens on
    // DESCENT when the cue begins, so a look that holds the wall gets the whole arc.
    //
    // Design rules, all deliberate:
    //  - Every scene writes into a shared "fresh" buffer; a single persistence pass
    //    then gives the wall a phosphor tail. Light fades, it does not cut.
    //  - Scenes dip through black over ~0.3 bar. Nothing flashes; the biggest lit
    //    area at any instant is a few tiles, a chevron field or a trace.
    //  - Palette is the show colour plus one hot accent. Amber (sodium/warning) is
    //    used only where it carries meaning (tunnel lamps, hazard) and only when the
    //    look is in colour; monochrome looks stay monochrome.
    //  - 210 panels, no allocation after the first call.
    // ──────────────────────────────────────────────────────────────────────
    _ugHash(n) {
        const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
        return s - Math.floor(s);
    }

    _ugSmooth(x) {
        return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
    }

    patternUndergroundSequence(color, time, audioData) {
        const panels = this.ledPanels;
        if (!panels || panels.length === 0) return;
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const cells = cols * rows;
        const hasAudio = !!(audioData && audioData.hasAudio);
        const bass = hasAudio ? (audioData.bass || 0) : 0;
        const mid = hasAudio ? (audioData.mid || 0) : 0;
        const treble = hasAudio ? (audioData.treble || 0) : 0;

        let ug = this._ug;
        if (!ug || ug.cells !== cells) {
            const modCols = Math.ceil(cols / 3);
            const modRows = Math.ceil(rows / 2);
            ug = this._ug = {
                cells, modCols, modRows,
                level: new Float32Array(cells),
                warm: new Float32Array(cells),
                fresh: new Float32Array(cells),
                freshWarm: new Float32Array(cells),
                trace: new Float32Array(cols),
                traceLo: new Float32Array(cols),
                traceHi: new Float32Array(cols),
                mod: new Float32Array(modCols * modRows),
                traceAcc: 0, sub: 0.2, lastT: -1e9, lastFrame: -1e9, b0: null,
                scratch: new BABYLON.Color3(),
                accent: new BABYLON.Color3(),
                amber: new BABYLON.Color3(1, 0.52, 0.1)
            };
        }

        // --- Music clock: the director's beat grid, else the BPM estimate --------
        const bpm = this.bpm || 130;
        const beatLen = 60 / bpm;
        const vj = this.vjDirector;
        const beats = (vj && Number.isFinite(vj.beatNumber))
            ? vj.beatNumber + (this.barPhase || 0) * 4 - Math.floor((this.barPhase || 0) * 4)
            : time / beatLen;
        const dtRaw = time - ug.lastT;
        // A slow frame or an interrupted wall pattern must not restart the film.
        const frameId = (this.scene && typeof this.scene.getFrameId === 'function') ? this.scene.getFrameId() : null;
        const wasAway = frameId !== null ? (frameId - ug.lastFrame > 3) : dtRaw > 0.5;
        const show = this.showDirector;
        const cueLocked = show?.immersionLook?.ledPattern === 18;
        const cueBars = cueLocked ? Math.max(0, show.cuePosition) : 0;
        const restart = cueLocked ? !ug.cueLocked || cueBars + 0.5 < ug.cueBars
            : ug.cueLocked || !Number.isFinite(ug.b0) || beats < ug.b0;
        if (restart) {
            // First frame or a reset beat clock: start at a bar line.
            ug.b0 = Math.floor(beats / 4) * 4;
            ug.level.fill(0); ug.warm.fill(0); ug.trace.fill(0);
            ug.traceAcc = 0;
        } else if (wasAway) {
            // The film clock keeps running while hidden, but stale phosphor does not.
            ug.level.fill(0); ug.warm.fill(0); ug.trace.fill(0);
            ug.traceAcc = 0;
        }
        if (frameId !== null) ug.lastFrame = frameId;
        ug.cueLocked = cueLocked;
        ug.cueBars = cueBars;
        const dt = Math.min(0.1, Math.max(0, dtRaw));
        ug.lastT = time;

        // --- Which scene, and how far into it ---------------------------------------
        const loopBars = cueLocked ? Math.min(UNDERGROUND_TOTAL_BARS - 0.0001, cueBars)
            : ((((beats - ug.b0) / 4) % UNDERGROUND_TOTAL_BARS) + UNDERGROUND_TOTAL_BARS) % UNDERGROUND_TOTAL_BARS;
        let scene = 0, start = 0;
        while (scene < UNDERGROUND_SCENES.length - 1 && loopBars >= start + UNDERGROUND_SCENES[scene].bars) {
            start += UNDERGROUND_SCENES[scene].bars;
            scene++;
        }
        const sceneBars = UNDERGROUND_SCENES[scene].bars;
        const local = loopBars - start;                       // bars into the scene
        const env = this._ugSmooth(local / 0.3) * this._ugSmooth((sceneBars - local) / 0.3);

        const fresh = ug.fresh, fw = ug.freshWarm;
        fresh.fill(0); fw.fill(0);
        const cx = (cols - 1) / 2, cy = (rows - 1) / 2;

        if (scene === 0) {
            // DESCENT. A rectangular service tunnel; depth is 1/max(|x|,|y|) so lamps
            // bunch toward the vanishing point exactly like a real perspective.
            const travel = time * (1.5 + bass * 1.3);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const x = (panel.col - cx) / cx;
                const y = (panel.row - cy) / cy;
                const ax = Math.abs(x) * 0.62, ay = Math.abs(y);
                const m = Math.max(ax, ay, 0.07);
                const ph = (1 / m) * 0.85 - travel;
                const f = ph - Math.floor(ph);
                const lamp = f < 0.2 ? 1 - f / 0.2 : 0;
                const near = Math.min(1, m * 1.25);        // far end of the tunnel is dark
                let v = 0, w = 0;
                if (ay >= ax) {
                    if (y > 0) { v = lamp * (0.3 + 0.7 * near); w = 1; }              // ceiling strips
                    else if (Math.abs(x) < 0.14) {                                    // floor centre line
                        const d = (ph * 2) - Math.floor(ph * 2);
                        v = d < 0.5 ? 0.3 * near : 0; w = 1;
                    } else { v = lamp * 0.14 * near; w = 1; }                          // wet-floor reflection
                } else {
                    v = (((Math.floor(ph) & 1) === 0) ? lamp * 0.5 : 0) * near + 0.04 * near;  // wall sconces
                    w = 1;
                }
                // The club, a long way ahead: a soft glow that leans on the bass.
                const g = Math.exp(-(x * x * 0.9 + y * y * 2.2) * 9) * (0.26 + bass * 0.5);
                if (g > v) { v = g; w = 0; }
                fresh[idx] = v; fw[idx] = w;
            }
        } else if (scene === 1) {
            // SIGNAL. Samples enter on the right and scroll left like a scope; the
            // graticule is barely there, the newest columns run hot.
            ug.traceAcc += dt * 16;
            while (ug.traceAcc >= 1) {
                ug.traceAcc -= 1;
                const tr = ug.trace;
                for (let c = 0; c < cols - 1; c++) tr[c] = tr[c + 1];
                const jitter = (this._ugHash(Math.floor(time * 30)) - 0.5) * 0.06;
                // Slow components only: a trace sweeping a panel faster than ~3 Hz
                // reads as a flash, and a photosensitive guest cannot opt out of it
                // by looking away from a 21 m wall.
                const s = hasAudio
                    ? (0.12 + bass * 0.95) * Math.sin(time * 6.0) + mid * 0.4 * Math.sin(time * 10.0 + 1.7) + treble * 0.25 * Math.sin(time * 15.0)
                    : 0.35 * Math.sin(time * 2.3) + 0.15 * Math.sin(time * 5.9);
                tr[cols - 1] = Math.max(-1, Math.min(1, s + jitter));
            }
            for (let c = 0; c < cols; c++) {
                const a = ug.trace[c], b = ug.trace[c > 0 ? c - 1 : 0];
                ug.traceLo[c] = (Math.min(a, b) + 1) * 0.5 * (rows - 1);
                ug.traceHi[c] = (Math.max(a, b) + 1) * 0.5 * (rows - 1);
            }
            const midRow = Math.round(cy);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const lo = ug.traceLo[panel.col], hi = ug.traceHi[panel.col];
                const d = panel.row < lo ? lo - panel.row : (panel.row > hi ? panel.row - hi : 0);
                let v = Math.max(0, 1 - d * 1.1);
                if (panel.row === midRow) v = Math.max(v, 0.12);
                else if (panel.col % 3 === 1) v = Math.max(v, 0.05);
                fresh[idx] = v;
                fw[idx] = this._ugSmooth((panel.col - (cols - 5)) / 4);
            }
        } else if (scene === 2) {
            // CONCRETE. 3x2-cell tiles; each beat ignites three of them, chosen by a
            // hash of the beat number so the same bar never repeats a pattern exactly.
            const mod = ug.mod;
            mod.fill(0);
            const beatIdx = Math.floor(beats);
            for (let b = beatIdx; b >= beatIdx - 1; b--) {
                const age = (beats - b) * beatLen;
                if (age > beatLen * 0.5) continue;
                const lvl = age < 0.12 ? age / 0.12 : 1;
                for (let k = 0; k < 3; k++) {
                    const mi = Math.floor(this._ugHash(b * 7.31 + k * 13.7 + 0.5) * mod.length);
                    if (lvl > mod[mi]) mod[mi] = lvl;
                }
            }
            const subTile = Math.floor(ug.modCols / 2);     // the bass slab, bottom centre
            mod[subTile] = Math.max(mod[subTile], bass * 0.9);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const mi = Math.floor(panel.col / 3) + Math.floor(panel.row / 2) * ug.modCols;
                const inC = panel.col % 3, inR = panel.row % 2;
                const shade = (inC === 1 ? 1 : 0.72) * (inR === 1 ? 1 : 0.84);
                fresh[idx] = Math.max(mod[mi] * shade, 0.025);
                fw[idx] = (inC === 1 && inR === 1) ? 1 : 0;
            }
        } else if (scene === 3) {
            // HAZARD. Chevrons march toward the centre line one cell per beat behind a
            // shutter that opens, holds and closes; the shutter edges stay lit.
            const open = this._ugSmooth(local / 1.2) * this._ugSmooth((sceneBars - local) / 1.2);
            const half = 0.12 + 0.9 * open;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const y = Math.abs((panel.row - cy) / cy);
                // Feathered shutter: a row fades in over ~one row height instead of
                // popping on the frame its centre crosses the edge.
                const inside = this._ugSmooth((half - y) / 0.25 + 0.1);
                const edge = Math.max(0, 1 - Math.abs(y - (half + 0.08)) / 0.2) * 0.55;
                let v = 0;
                if (inside > 0) {
                    const u = (Math.abs(panel.col - cx) + panel.row) * 0.25 - beats * 0.25;
                    const band = 0.5 + 0.5 * Math.sin(u * 6.2831853);
                    v = Math.max(0, Math.min(1, (band - 0.45) * 4)) * (0.8 + bass * 0.2) * inside;
                }
                v = Math.max(v, edge);
                fresh[idx] = v; fw[idx] = 1;
            }
        } else if (scene === 4) {
            // DATAFALL. Every column carries drops with a long tail and a hot head;
            // staggered cycles leave moving gaps instead of permanently dark strips.
            const fall = 1 + bass * 0.5;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const c = panel.col;
                const speed = (2.0 + this._ugHash(c + 7.7) * 3.2) * (bpm / 130) * fall;
                const tail = 4 + this._ugHash(c + 41.3) * 4;
                const period = rows + tail + 2;
                const head = ((time * speed + this._ugHash(c + 99.9) * period * 2) % period) - 1;
                const k = head - (rows - 1 - panel.row);       // rows behind the head
                if (k < 0 || k > tail) continue;
                const idx = panel.row * cols + c;
                const t = 1 - k / tail;
                fresh[idx] = t * t * (k < 1 ? 1 : 0.8);
                fw[idx] = k < 1 ? 1 : 0;
            }
        } else {
            // SUB. One slow surface that rises with the low end like a cone settling;
            // scanlines keep it a screen, and the surface line is the only hot part.
            const target = hasAudio ? bass : 0.3 + 0.3 * (this.beatEnvelope || 0);
            ug.sub += (target - ug.sub) * (1 - Math.exp(-dt * (target > ug.sub ? 14 : 3)));
            const base = 1.6 + ug.sub * 5.2;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const hgt = base + 0.55 * Math.sin(time * 0.9 + panel.col * 0.35) + 0.4 * Math.sin(time * 0.55 - panel.col * 0.18);
                const depth = hgt - panel.row;
                const line = Math.max(0, 1 - Math.abs(depth) * 1.1);
                const fill = depth > 0 ? (0.14 + 0.3 * Math.min(1, depth / Math.max(1, hgt))) : 0;
                const scan = (panel.row & 1) ? 1 : 0.78;
                fresh[idx] = Math.max(fill * scan, line);
                fw[idx] = line > fill ? line : 0;
            }
        }

        // --- Persistence, then one write per panel ---------------------------------
        const decay = Math.exp(-dt / UNDERGROUND_SCENES[scene].tau);
        const level = ug.level, warm = ug.warm;
        for (let i = 0; i < cells; i++) {
            const f = fresh[i] * env;
            const held = level[i] * decay;
            if (f >= held) { level[i] = f; warm[i] = fw[i]; } else { level[i] = held; }
        }

        // Accent: amber only where it means something and only in a colour look.
        const accent = ug.accent;
        const amber = !this.ledMonochrome && (scene === 0 || scene === 3);
        if (amber) accent.copyFrom(ug.amber);
        else accent.set(color.r + (1 - color.r) * 0.65, color.g + (1 - color.g) * 0.65, color.b + (1 - color.b) * 0.65);

        const out = ug.scratch;
        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const idx = panel.row * cols + panel.col;
            const v = level[idx];
            if (v < 0.02) { this.updateLEDPanel(panel, color, 0); continue; }
            const w = warm[idx];
            out.set(
                color.r + (accent.r - color.r) * w,
                color.g + (accent.g - color.g) * w,
                color.b + (accent.b - color.b) * w
            );
            this.updateLEDPanel(panel, out, Math.min(1, v) * (1.1 - 0.1 * v));
        }
    }


    patternAestheticShapes(color, time) {
        const panels = this.ledPanels;
        if (!panels?.length) return;
        const cols = this.ledCols || 21, rows = this.ledRows || 10;
        const beat = this.spotSequence && this.spotSequenceBeat ? this.spotSequenceBeat(time)
            : this.spotRigBeat ? this.spotRigBeat(time)
            : (this.vjDirector?.beatNumber || 0) + ((this.barPhase || 0) * 4 % 1);
        const stride = (this.vjBPM || this.bpm || 120) > 150 ? 2 : 1;
        const step = Math.floor(beat / stride);
        const program = ((Math.floor(beat / 16) % 8) + 8) % 8;
        let state = this._aestheticLed;
        if (!state || state.level.length !== panels.length) {
            state = this._aestheticLed = { level: new Float32Array(panels.length), time, program, step };
        }
        const dt = Math.min(0.1, Math.max(0, time - state.time));
        state.time = time; state.program = program; state.step = step;
        const ease = 1 - Math.exp(-dt / (this.photosensitiveSafeMode ? 0.45 : 0.22));
        const peak = Math.min(1, Math.max(0, ((this.ledWallLevel ?? 0.55) - 0.6) / 0.3));
        const cx = (cols - 1) / 2, cy = (rows - 1) / 2;
        for (let i = 0; i < panels.length; i++) {
            const panel = panels[i], x = panel.col - cx, y = panel.row - cy;
            const radius = 2 + step % 4 * 1.5;
            let shape;
            if (program === 0) shape = Math.max(0, 1 - Math.abs(Math.hypot(x * 0.8, y) - radius));
            else if (program === 1) shape = Math.max(0, 1 - Math.abs(Math.max(Math.abs(x * 0.7), Math.abs(y)) - radius * 0.65));
            else if (program === 2) shape = (panel.col + step) % 5 < 2 ? 0.8 : 0;
            else if (program === 3) shape = Math.max(0, 1 - Math.abs(Math.abs(x) * 0.5 + Math.abs(y) - radius));
            else if (program === 4) shape = (Math.floor(panel.col / 3) + Math.floor(panel.row / 2) + step) % 3 === 0 ? 0.8 : 0;
            else if (program === 5) shape = Math.max(0, 1 - Math.abs(y - Math.sin(x * 0.45 + step * 0.5) * 2.5));
            else if (program === 6) shape = Math.max(0, 1 - Math.abs(Math.abs(y) - (step % 4 + 0.5)));
            else shape = Math.max(0, 1 - Math.abs(Math.abs(x * 0.6) - Math.abs(y) - step % 3));
            const target = 0.1 + shape * (this.photosensitiveSafeMode ? 0.3 : 0.55 + 0.3 * peak);
            state.level[i] += (target - state.level[i]) * ease;
            this.updateLEDPanel(panel, color, state.level[i]);
        }
    }

    // ──────────────────────────────────────────────────────────────────────
    // WAREHOUSE SHAPES
    //
    // The wall as a club screen: bars, tiles, rings, slats, diamonds, a scan, a checker and
    // a radar, cut hard on the beat. Every bar-aligned program change is chosen from the
    // music's energy (the Show Director's slow EMA blended with the live bass), so a quiet
    // groove gets big slow moves and a peak gets every-beat flashing shapes.
    //
    // Colour comes from the look: black and white (the monochrome backstop), one colour
    // (the wall colour with white-hot flashes) or several (`ledMulti`: the wall colour, its
    // complement and white).
    //
    // Photosensitivity is part of the design, not an afterthought:
    //  - ONE flash governor. Beat edges propose a flash; none is accepted closer than
    //    WAREHOUSE_MIN_FLASH_GAP, so no panel can flash more than ~3 times a second however
    //    fast the tempo. Shapes MOVE on every beat; they only FLASH on accepted ones.
    //  - Photosensitive Safe Mode keeps the movement and removes the flash: a slower attack,
    //    a lower peak and a lifted floor, so the wall pulses instead of strobing.
    //  - Coverage is bounded (no program lights more than about half the wall) and program
    //    changes dip through black over ~0.25 s instead of cutting.
    // ──────────────────────────────────────────────────────────────────────
    patternWarehouse(color, time, audioData) {
        if (this.showDirector?.program === 'aesthetic' && this.showDirector.isDriving()) {
            this.patternAestheticShapes(color, time);
            return;
        }
        const panels = this.ledPanels;
        if (!panels || panels.length === 0) return;
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const cells = cols * rows;
        const hasAudio = !!(audioData && audioData.hasAudio);
        const bass = hasAudio ? (audioData.bass || 0) : 0;
        const safe = !!this.photosensitiveSafeMode;

        let wh = this._wh;
        if (!wh || wh.cells !== cells) {
            wh = this._wh = {
                cells,
                modCols: Math.ceil(cols / 3), modRows: Math.ceil(rows / 2),
                level: new Float32Array(cells), tone: new Uint8Array(cells),
                fresh: new Float32Array(cells), freshTone: new Uint8Array(cells),
                mod: new Float32Array(Math.ceil(cols / 3) * Math.ceil(rows / 2)),
                energy: 0.4, flashAt: -1e9, flashLevel: 0, lastBeat: -1, flashBeat: -1,
                program: 0, programBar: -1, lastFrame: -1e9, lastT: -1e9, stabLine: 0, stabHorizontal: false,
                scratch: new BABYLON.Color3(), hot: new BABYLON.Color3()
            };
        }

        // --- clock: the director's beat grid, else the BPM estimate -------------------
        const bpm = this.bpm || 130;
        const beatLen = 60 / bpm;
        const vj = this.vjDirector;
        const beats = (vj && Number.isFinite(vj.beatNumber))
            ? vj.beatNumber + ((this.barPhase || 0) * 4 - Math.floor((this.barPhase || 0) * 4))
            : time / beatLen;
        const frameId = (this.scene && typeof this.scene.getFrameId === 'function') ? this.scene.getFrameId() : null;
        const away = frameId !== null ? (frameId - wh.lastFrame > 3) : (time - wh.lastT > 0.5);
        if (away) {
            wh.level.fill(0); wh.tone.fill(0); wh.lastBeat = -1; wh.programBar = -1; wh.flashAt = -1e9;
        }
        if (frameId !== null) wh.lastFrame = frameId;
        const dt = Math.min(0.1, Math.max(0, time - wh.lastT));
        wh.lastT = time;
        const bi = Math.floor(beats);
        const bar = Math.floor(beats / 4);
        const beatInBar = bi - bar * 4;
        // Above ~2.5 beats a second (150 BPM) the shapes step every other beat: a program
        // that changes on every beat of a fast track would flicker faster than the flash limit.
        const stride = beatLen < WAREHOUSE_MIN_FLASH_GAP ? 2 : 1;
        const sb = Math.floor(beats / stride);                        // the beat the SHAPES step on
        wh.stride = stride;

        // --- energy, 0..1 --------------------------------------------------------------
        const sd = this.showDirector;
        const slow = (sd && Number.isFinite(sd._energy))
            ? Math.min(1, sd._energy / 0.4)
            : Math.min(1, (this.masterIntensity == null ? 0.7 : this.masterIntensity) * 0.8);
        const target = Math.min(1, 0.65 * slow + 0.35 * Math.min(1, bass * 1.3));
        wh.energy += (target - wh.energy) * (1 - Math.exp(-dt * 1.5));
        const en = wh.energy;

        // --- program: chosen on a bar line from the energy band, never the same twice --
        const barsPerProgram = en > 0.6 ? 1 : 2;
        const slot = Math.floor(bar / barsPerProgram);
        if (wh.programBar !== slot) {
            wh.programBar = slot;
            const band = en < 0.3 ? WAREHOUSE_PROGRAMS.low : (en < 0.6 ? WAREHOUSE_PROGRAMS.mid : WAREHOUSE_PROGRAMS.high);
            let pick = band[Math.floor(this._ugHash(slot * 3.7 + 1.3) * band.length)];
            if (pick === wh.program) pick = band[(band.indexOf(pick) + 1) % band.length];
            wh.program = pick;
        }
        const local = (beats - slot * barsPerProgram * 4) / 4;          // bars into the program
        const env = this._ugSmooth(local / 0.12) * this._ugSmooth((barsPerProgram - local) / 0.12);

        // --- flash governor ---------------------------------------------------------------
        // Beat edges propose; the energy decides how many beats flash; the gap rule disposes.
        if (bi !== wh.lastBeat) {
            wh.lastBeat = bi;
            const every = en < 0.3 ? 4 : (en < 0.6 ? 2 : 1);
            const proposed = bi % stride === 0 && beatInBar % every === 0 &&
                time - wh.flashAt >= WAREHOUSE_MIN_FLASH_GAP;
            const granted = proposed && (safe || typeof this._tryClubFlash !== 'function' ||
                this._tryClubFlash(time, 'warehouse-led', WAREHOUSE_MIN_FLASH_GAP));
            if (granted) {
                wh.flashAt = time;
                wh.flashBeat = bi;
                wh.stabLine = Math.floor(this._ugHash(bi * 5.1 + 2.2) * 100);
                wh.stabHorizontal = this._ugHash(bi * 1.9 + 7.7) > 0.5;
            }
        }
        const since = Math.max(0, time - wh.flashAt);
        const decay = safe ? 0.38 : 0.20 - 0.09 * en;
        let fl = Math.exp(-since / decay);
        if (safe) fl *= this._ugSmooth(since / 0.14);      // a slow attack: a swell, not a hit
        wh.flashLevel = fl;
        const lo = safe ? 0.42 : 0.26;                     // resting level of a lit shape
        const hi = safe ? 0.72 : 1.0;                      // level at the top of a flash
        const lit = lo + (hi - lo) * fl;
        const hot = !safe && fl > 0.72;                    // white-hot only at the top of a real flash

        const multi = !!this.ledMulti && !this.ledMonochrome;
        const fresh = wh.fresh, ft = wh.freshTone;
        fresh.fill(0); ft.fill(0);
        const cx = (cols - 1) / 2, cy = (rows - 1) / 2;
        const ASPECT = 1.2;                                // panels are 1.2 m wide, 1.0 m tall
        const flip = (bar & 1) ? -1 : 1;
        // Tone 2 = white-hot, 1 = the accent colour, 0 = the wall colour. At the top of a flash only
        // the even shapes go white-hot, so the wall colour (and the accent) stays visible on the rest.
        const tn = (parity) => (hot && (parity & 1) === 0 ? 2 : (multi ? (parity & 1) : 0));
        const prog = wh.program;

        if (prog === 0) {
            // BARS: vertical bars march sideways a column a beat; alternate bars take the flash.
            const spacing = en > 0.6 ? 4 : 5;                      // never more than 40% of the columns
            const width = en > 0.5 ? 2 : 1;
            const pos = beats * flip;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const u = panel.col - pos;
                const m = ((u % spacing) + spacing) % spacing;
                if (m >= width) continue;
                const id = Math.floor(u / spacing);
                const on = ((id & 1) === (sb & 1));
                fresh[panel.row * cols + panel.col] = on ? lit : lo;
                ft[panel.row * cols + panel.col] = tn(id);
            }
        } else if (prog === 1) {
            // BLOCKS: 3x2 tiles; each beat lights a handful, more as the energy climbs.
            const mod = wh.mod;
            mod.fill(0);
            const count = 2 + Math.floor(en * 5);
            for (let b = sb; b >= sb - 1; b--) {
                for (let k = 0; k < count; k++) {
                    const mi = Math.floor(this._ugHash(b * 7.31 + k * 13.7 + 0.5) * mod.length);
                    const level = b === sb ? lit : lo * 0.9;
                    if (level > mod[mi]) mod[mi] = level;
                }
            }
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const mi = Math.floor(panel.col / 3) + Math.floor(panel.row / 2) * wh.modCols;
                const idx = panel.row * cols + panel.col;
                fresh[idx] = mod[mi];
                ft[idx] = tn(mi);
            }
        } else if (prog === 2 || prog === 4) {
            // RINGS (2) expand from the centre and DIAMONDS (4) collapse into it, one per beat.
            const diamond = prog === 4;
            const maxR = Math.hypot(cx * ASPECT, cy) + 1;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const dx = (panel.col - cx) * ASPECT, dy = panel.row - cy;
                const d = diamond ? Math.abs(dx) + Math.abs(dy) * 1.2 : Math.hypot(dx, dy);
                let best = 0, bestTone = 0;
                for (let k = 0; k < 3; k++) {
                    const age = (beats / stride - (sb - k));       // stepped beats since this ring was born
                    const r = diamond ? maxR * 1.3 * (1 - age / 3) : age * (maxR / 3);
                    const thick = 1.0 + 0.5 * en;
                    const off = Math.abs(d - r);
                    if (off >= thick) continue;
                    const v = (1 - off / thick) * (k === 0 ? lit : lo * (1 - k * 0.3));
                    if (v > best) { best = v; bestTone = tn(sb - k); }
                }
                if (best > 0) { fresh[panel.row * cols + panel.col] = best; ft[panel.row * cols + panel.col] = bestTone; }
            }
        } else if (prog === 3) {
            // SLATS: horizontal bars that slide up and down; alternate bars take the flash.
            const spacing = 3;
            const pos = beats * 0.75 * flip;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const u = panel.row - pos;
                const m = ((u % spacing) + spacing) % spacing;
                if (m >= 1) continue;
                const id = Math.floor(u / spacing);
                const idx = panel.row * cols + panel.col;
                fresh[idx] = ((id & 1) === (sb & 1)) ? lit : lo;
                ft[idx] = tn(id);
            }
        } else if (prog === 5) {
            // SCAN: a vertical line crosses the wall once a bar (the direction alternates),
            // and at higher energy a horizontal one crosses every two bars.
            const sweep = (beats / 4 - bar);                      // 0..1 across the bar
            const x = (flip > 0 ? sweep : 1 - sweep) * (cols - 1);
            const y = ((beats / 8) % 1) * (rows - 1);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const vx = Math.max(0, 1 - Math.abs(panel.col - x) / 1.1);
                const vy = en > 0.35 ? Math.max(0, 1 - Math.abs(panel.row - y) / 0.9) : 0;
                const v = Math.max(vx, vy * 0.85);
                if (v > 0) { fresh[idx] = v * lit; ft[idx] = tn(vx >= vy ? 0 : 1); }
            }
        } else if (prog === 6) {
            // CHECKER: 2x2 blocks that invert every beat. Half the wall is always lit, so
            // the total light holds steady while every panel changes at only half the beat rate.
            // The new half ramps in over the first fifth of the beat while the old half decays, so
            // an inversion is a cross-fade at constant coverage, not a frame of full wall.
            const ramp = this._ugSmooth((beats / stride - sb) / 0.2);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const parity = (Math.floor(panel.col / 2) + Math.floor(panel.row / 2) + sb) & 1;
                if (parity) continue;
                const idx = panel.row * cols + panel.col;
                fresh[idx] = lit * 0.9 * ramp;
                ft[idx] = tn(sb);
            }
        } else {
            // RADAR: one or two wedges sweeping round the centre, a turn every two bars.
            const wedges = en > 0.5 ? 2 : 1;
            const theta = (beats / 8) * Math.PI * 2 * flip;
            const width = 0.42 + 0.25 * fl;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const ang = Math.atan2(panel.row - cy, (panel.col - cx) * ASPECT);
                let best = 0, tone = 0;
                for (let w = 0; w < wedges; w++) {
                    let d = Math.abs(ang - (theta + w * Math.PI));
                    d = Math.min(d % (Math.PI * 2), Math.PI * 2 - (d % (Math.PI * 2)));
                    const v = Math.max(0, 1 - d / width);
                    if (v > best) { best = v; tone = w; }
                }
                if (best > 0) { const idx = panel.row * cols + panel.col; fresh[idx] = best * lit; ft[idx] = tn(tone); }
            }
        }

        // STAB: at higher energy each accepted flash also throws one full row or column
        // of white across the wall, the kind of single bar an LED strobe-line gives.
        if (en > 0.5 && !safe && fl > 0.3) {
            const row = wh.stabHorizontal;
            const line = row ? wh.stabLine % rows : wh.stabLine % cols;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                if ((row ? panel.row : panel.col) !== line) continue;
                const idx = panel.row * cols + panel.col;
                if (fl * 0.9 > fresh[idx]) { fresh[idx] = fl * 0.9; ft[idx] = 2; }
            }
        }

        // --- persistence, then one write per panel ----------------------------------------
        // The checker inverts every beat, so a long tail would light both halves at once and
        // turn a 50% pattern into a 100% wall; it gets a short tail.
        const tau = Math.max(0.07, 0.22 - 0.12 * en) * (safe ? 1.6 : 1) * (prog === 6 ? 0.45 : 1);
        const keep = Math.exp(-dt / tau);
        const level = wh.level, tone = wh.tone;
        for (let i = 0; i < cells; i++) {
            const f = fresh[i] * env;
            const held = level[i] * keep;
            if (f >= held) { level[i] = f; tone[i] = ft[i]; } else { level[i] = held; }
        }

        const accent = this.ledAccentColor || color;
        const hotColor = wh.hot;
        hotColor.set(color.r + (1 - color.r) * 0.7, color.g + (1 - color.g) * 0.7, color.b + (1 - color.b) * 0.7);
        const out = wh.scratch;
        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const idx = panel.row * cols + panel.col;
            const v = level[idx];
            if (v < 0.02) { this.updateLEDPanel(panel, color, 0); continue; }
            const t = tone[idx];
            const src = t === 2 ? hotColor : (t === 1 && multi ? accent : color);
            out.set(src.r, src.g, src.b);
            this.updateLEDPanel(panel, out, Math.min(1, v));
        }
    }

    // ──────────────────────────────────────────────────────────────────────
    // SET DJ NAME EXTRACTION (used to match the booth DJ's look to the set)
    //
    // Reads the currently playing set's metadata and returns a DJ name only when it is unambiguous,
    // and a gender only when that is certain. Never prepends "DJ" unless "DJ" is part of the artist's
    // real name in the set metadata, and returns null when uncertain so nothing is ever guessed.
    // ──────────────────────────────────────────────────────────────────────

    static _cleanSetTitle(raw) {
        let s = String(raw || '').trim();
        s = s.replace(/\.(mp3|m4a|ogg|opus|wav|flac|aac|webm)$/i, '');
        s = s.replace(/\s*[([][^\])]*[\])]/g, '').trim();
        s = s.replace(/^\d{1,4}\s*[-._)]\s*/, '').trim();
        return s.replace(/\s+/g, ' ').trim();
    }

    static _normalizeAsciiBanner(text) {
        return String(text || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/[^A-Z0-9\s.'&-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    static _validateSetDjCandidate(candidate) {
        if (!candidate || typeof candidate !== 'string') return null;
        const name = LEDPatternMethods._normalizeAsciiBanner(candidate.replace(/^by\s+/i, '').trim());
        if (!name || name.length < 3 || name.length > 26) return null;
        if (/^(THE\s+)?DJ$/i.test(name) || /^NOCTURNE$/i.test(name)) return null;
        if (/HTTPS?:|WWW\.|\.[A-Z]{2,4}(\/|$)|[/\\]/i.test(name)) return null;
        if (!/[A-Z]/.test(name) || /^\d+$/.test(name)) return null;
        if (/\b(EPISODE|PODCAST|COLOURIZON|RESIDENT|RECORDED|SET|MIX|RADIO|SHOW|SESSION|SESSIONS|STREAM|BROADCAST|VOL|VOLUME|PART|TRACK|FEAT|FT|HOUR|MIN|MINS|KBPS|UNTITLED|UNKNOWN|AUDIO|FILE|FOLDER)\b/.test(name)) {
            return null;
        }
        const words = name.split(/\s+/);
        if (words.length < 1 || words.length > 4) return null;
        if (words.some(w => /^\d{3,}$/.test(w))) return null;
        if (words.every(w => NON_DJ_NAME_WORDS.has(w.toLowerCase().replace(/[^a-z]/g, '')))) return null;
        return name;
    }

    /**
     * Extract a high-confidence DJ name from the running set's metadata, or null when uncertain.
     * Never adds "DJ" in front of a name; "DJ" only appears when explicitly part of the DJ's name.
     */
    static extractSetDjName(info = {}) {
        const label = typeof info === 'string' ? info : (info && info.label) || '';
        const savedName = (info && info.savedName) || '';
        const url = (info && info.url) || '';

        for (const raw of [label, savedName]) {
            if (!raw || typeof raw !== 'string') continue;
            if (/^https?:\/\//i.test(raw.trim())) continue;
            const text = LEDPatternMethods._cleanSetTitle(raw);
            if (!text) continue;

            // 1. "<Show / Mix> by <DJ Name>" (e.g. "Resident by Hernan Cattaneo", "Colourizon 168 by Miss Melera")
            const byMatch = /\bby\s+([A-Za-z\u00C0-\u024F0-9][A-Za-z\u00C0-\u024F0-9\s.'&-]{1,28})$/i.exec(text);
            if (byMatch) {
                const afterBy = byMatch[1].split(/\s+[-–—|:/]\s+/)[0].trim();
                const valid = LEDPatternMethods._validateSetDjCandidate(afterBy);
                if (valid) return valid;
            }

            // 2. "<DJ Name> - <Set / Episode / Podcast>" or "<Show #> - <DJ Name>"
            const sepMatch = /^([A-Za-z\u00C0-\u024F0-9][A-Za-z\u00C0-\u024F0-9\s.'&-]{1,28}?)\s*(?:[-–—|:]|\bpresents\b|\blive\s+(?:at|from|in|on)\b)\s+(.+)$/i.exec(text);
            if (sepMatch) {
                const left = sepMatch[1].trim();
                const right = sepMatch[2].trim();
                const validLeft = LEDPatternMethods._validateSetDjCandidate(left);
                if (validLeft) return validLeft;
                const validRight = LEDPatternMethods._validateSetDjCandidate(right.split(/\s+[-–—|:]\s+/)[0]);
                if (validRight && /\b(resident|colourizon|episode|ep\.?|podcast|session|show)\b/i.test(left)) {
                    return validRight;
                }
            }
        }

        // 3. Known artist feed/stream URLs when the episode title alone omits the artist
        for (const candidateUrl of [url, label]) {
            if (!candidateUrl || typeof candidateUrl !== 'string') continue;
            if (/podcast\.hernancattaneo\.com/i.test(candidateUrl)) return 'HERNAN CATTANEO';
            if (/soundcloud\.com\/missmelera(\/|$)/i.test(candidateUrl) || /-missmelera-/i.test(candidateUrl)) {
                return 'MISS MELERA';
            }
        }
        return null;
    }

    /**
     * Infer 'male' or 'female' for a DJ from set metadata when high-confidence, or null when uncertain.
     */
    static inferSetDjGender(info = {}) {
        const djName = typeof info === 'string' && /^[A-Z0-9\s.'&-]+$/.test(info)
            ? LEDPatternMethods._validateSetDjCandidate(info)
            : LEDPatternMethods.extractSetDjName(info);
        if (!djName) return null;
        if (KNOWN_FEMALE_DJS.has(djName)) return 'female';
        if (KNOWN_MALE_DJS.has(djName)) return 'male';
        const tokens = djName.split(/\s+/).map(t => t.replace(/[^A-Z]/g, '')).filter(Boolean);
        const first = tokens[0] === 'DJ' ? tokens[1] : tokens[0];
        if (!first) return null;
        if (FEMALE_FIRST_NAMES.has(first)) return 'female';
        if (MALE_FIRST_NAMES.has(first)) return 'male';
        return null;
    }
}

window.LEDPatterns = {};
for (const name of Object.getOwnPropertyNames(LEDPatternMethods.prototype)) {
    if (name !== 'constructor') window.LEDPatterns[name] = LEDPatternMethods.prototype[name];
}
for (const name of ['extractSetDjName', 'inferSetDjGender', '_cleanSetTitle', '_normalizeAsciiBanner', '_validateSetDjCandidate']) {
    window.LEDPatterns[name] = LEDPatternMethods[name];
}
