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

    /**
     * Shared zero-allocation musical clock for immersive LED geometry.
     * Anchors pattern travel, symmetry morphing, and stepped geometry to the
     * club's live beat/bar grid (`spotRigBeat` / `vjDirector.beatNumber`) while
     * honoring `ledWallSpeed`, kick envelope, and Photosensitive Safe Mode.
     */
    _ledMusicState(time, audioData) {
        const st = this._ledMusic || (this._ledMusic = {
            lastTime: NaN, animTime: 0, smoothStep: 0, lastStep: NaN,
            kickSmooth: 0, bpm: 128, beats: 0, beatFrac: 0, step: 0, bar: 0,
            kick: 0, speed: 1, flow: 0, safe: false
        });
        const safe = !!this.photosensitiveSafeMode;
        const rawSpeed = Number.isFinite(this.ledWallSpeed) ? this.ledWallSpeed : 1;
        const speed = safe
            ? Math.min(0.65, Math.max(0.25, rawSpeed * 0.65))
            : Math.max(0.25, Math.min(2.5, rawSpeed));

        let dt = 0;
        if (!Number.isFinite(st.lastTime) || time < st.lastTime || time - st.lastTime > 1.0) {
            st.animTime = time * speed;
        } else {
            dt = Math.min(0.1, Math.max(0, time - st.lastTime));
            st.animTime += dt * speed;
        }
        st.lastTime = time;

        const rawBpm = this.vjDirector?.bpm || this.vjBPM || this.bpm || 128;
        const bpm = Math.max(60, Math.min(200, rawBpm));
        let beats;
        if (typeof this.spotRigBeat === 'function') {
            beats = this.spotRigBeat(time);
        } else if (this.vjDirector && Number.isFinite(this.vjDirector.beatNumber)) {
            const inBar = ((this.vjDirector.beatNumber % 4) + 4) % 4;
            const frac = Math.max(0, Math.min(1, (this.barPhase || 0) * 4 - inBar));
            beats = this.vjDirector.beatNumber + frac;
        } else {
            beats = time * bpm / 60;
        }

        const stride = (bpm > 150 || safe) ? 2 : 1;
        const steppedBeat = beats / stride;
        const step = Math.floor(steppedBeat);
        const stepFrac = steppedBeat - step;
        if (!Number.isFinite(st.lastStep) || Math.abs(steppedBeat - st.smoothStep) > 3) {
            st.smoothStep = steppedBeat;
        } else {
            const ease = 1 - Math.exp(-(dt || 1 / 60) / (safe ? 0.34 : 0.13));
            st.smoothStep += (steppedBeat - st.smoothStep) * ease;
        }
        st.lastStep = steppedBeat;

        const hasAudio = !!(audioData && audioData.hasAudio);
        const bass = hasAudio ? (audioData.bass || 0) : 0;
        const rawEnv = Math.max(
            this.beatEnvelope || 0,
            (this.kickPulse || 0) * 1.35,
            hasAudio ? Math.max(0, bass - 0.32) * 0.9 : 0
        );
        const envTarget = safe ? Math.min(0.32, rawEnv * 0.45) : Math.min(1, rawEnv);
        const envRate = 1 - Math.exp(-(dt || 1 / 60) * (envTarget > st.kickSmooth ? 22 : 7.5));
        st.kickSmooth += (envTarget - st.kickSmooth) * envRate;

        st.bpm = bpm;
        st.beats = beats;
        st.beatFrac = ((beats % 1) + 1) % 1;
        st.step = step;
        st.stepFrac = stepFrac;
        st.bar = Math.floor(beats / 4);
        st.kick = st.kickSmooth;
        st.speed = speed;
        st.safe = safe;
        st.flow = st.animTime * 0.52 + beats * 0.58 * Math.min(1.6, 0.55 + speed * 0.45);
        return st;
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
     * patternHypnoticSpiral — Beat-locked Counter-Rotating Spiral Vortex & Cathedral Gates.
     *
     * Interleaving logarithmic spiral arms and beat-stepped polygon portals (triangle -> diamond ->
     * hexagon -> octagon) that counter-rotate and breathe with the kick in the show's active palette.
     * Keeps the method name at slot [0] for saved-preset compatibility.
     */
    patternHypnoticSpiral(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : (cols / rows) * 0.48;
        const maxR = Math.max(1, Math.hypot(centerX * layoutScale, centerY * tileAspect));

        const m = this._ledMusicState(time, audioData);
        const hasAudio = !!(audioData && audioData.hasAudio);
        const bass = hasAudio ? (audioData.bass || 0) : 0;

        if (this._spiralBassEnv === undefined) this._spiralBassEnv = 0;
        const k = bass > this._spiralBassEnv ? 0.48 : 0.08;
        this._spiralBassEnv += (bass - this._spiralBassEnv) * k;
        const breath = Math.max(m.kick, hasAudio ? this._spiralBassEnv : (0.35 + 0.35 * Math.sin(m.animTime * 1.4)));

        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const baseColor = color || this.cachedColors.cyan;

        const barFlip = (m.bar & 1) ? -1 : 1;
        const spinA = m.flow * 1.15 * barFlip + m.smoothStep * 0.28;
        const spinB = -m.flow * 0.85 * barFlip - m.smoothStep * 0.18;
        const arms = 3 + (m.bar % 3); // 3, 4, 5 spiral arms evolving per bar
        const polySides = 3 + ((m.bar >> 1) % 4); // 3, 4, 5, 6-sided hypnotic inner portal
        const slice = (Math.PI * 2) / polySides;
        const cosHalf = Math.cos(Math.PI / polySides);
        const portalTravel = m.beats * 0.42;

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const r = Math.hypot(dx, dy);
            const rn = r / maxR;
            const theta = Math.atan2(dy, dx);

            // 1. Dual counter-rotating logarithmic spiral arms locked to the beat flow
            const twist = Math.log(r + 1.15) * 3.1;
            const armA = Math.pow(Math.max(0, Math.cos(theta * arms + twist - spinA)), 5.0);
            const armB = Math.pow(Math.max(0, Math.cos(theta * arms - twist * 0.85 - spinB)), 6.0);

            // 2. Beat-marching sacred-polygon portal rings expanding from the vortex eye
            const aPoly = (((theta + spinB * 0.5) % slice) + slice) % slice - slice * 0.5;
            const polyDist = (r * Math.cos(aPoly)) / Math.max(0.35, cosHalf);
            const gateWave = Math.pow(Math.max(0, Math.cos((polyDist * 0.52 - portalTravel) * Math.PI)), 7.0);

            // 3. Hypnotic central singularity breathing on the kick
            const eyeGlow = Math.exp(-(rn * rn) / (0.045 + breath * 0.035)) * (0.42 + breath * 0.58);

            const spiralMix = Math.max(armA * 0.85, armB * 0.68) * Math.min(1, rn * 1.45 + 0.15);
            const intensity = Math.min(1.0, spiralMix + gateWave * 0.56 * (0.5 + breath * 0.5) + eyeGlow);
            if (intensity < 0.03) {
                this.updateLEDPanel(panel, baseColor, 0);
                continue;
            }

            const bandIdx = (armA >= armB ? 0 : 1) ^ (gateWave > 0.55 ? 1 : 0);
            const crest = Math.max(0, intensity - 0.64) * (0.65 + breath * 0.55);
            this._resolveLedTone(baseColor, bandIdx, crest, tone);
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
     * patternConcentricRings — beat-born hypnotic superellipse & orbital rings rippling outward
     * across the full curved arc, morphing smoothly between circular, elliptical, and lobed contours.
     */
    patternConcentricRings(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : (cols / rows) * 0.48;

        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = 3.8 + bass * 2.2 + m.kick * 0.8;

        const shapes = this._ensureExpandingShapes('rings', m.animTime, 0.58, 3.6, 6, (s, i) => {
            const seed = (s.serial ?? i) + 1;
            s.lobes = [0, 3, 4, 6][seed % 4];
            s.warp = s.lobes === 0 ? 0 : 0.14;
            s.phase = (seed * 1.0472) % (Math.PI * 2);
            s.spin = (seed & 1) ? 0.65 : -0.65;
        });
        const ringWidth = 0.95 + m.kick * 0.22;
        const orbitShift = Math.sin(m.beats * Math.PI * 0.25) * 0.85;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const dx = (panel.col - centerX) * layoutScale - orbitShift * 0.35;
            const dy = (panel.row - centerY) * tileAspect;
            const baseDist = Math.sqrt(dx * dx + dy * dy);
            const theta = Math.atan2(dy, dx);

            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const warp = s.warp ? (1 + s.warp * Math.cos(s.lobes * theta + s.phase + m.flow * s.spin)) : 1;
                const dist = baseDist * warp;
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
     * patternNestedSquares — rotating geometric frames that morph between crisp squares,
     * diamonds, and octagons on the beat across all 72 columns without abrupt full-field steps.
     */
    patternNestedSquares(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : (cols / rows) * 0.48;

        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = 3.5 + bass * 2.1;

        const shapes = this._ensureExpandingShapes('squares', m.animTime, 0.68, 3.9, 6, (s, i) => {
            const seed = (s.serial ?? i);
            // Alternate square (0°), diamond (45°), and octagon blend per spawned frame
            s.kind = seed % 3;
            s.tiltDir = (seed & 1) ? 1 : -1;
        });
        const lineWidth = 0.90;
        const baseTurn = m.smoothStep * (Math.PI / 12); // smooth 15° musical rotation per beat
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            const px = (panel.col - centerX) * layoutScale;
            const py = (panel.row - centerY) * tileAspect;

            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const ang = baseTurn * s.tiltDir + (s.kind === 1 ? Math.PI * 0.25 : 0);
                const ca = Math.cos(ang), sa = Math.sin(ang);
                const rx = Math.abs(px * ca - py * sa);
                const ry = Math.abs(px * sa + py * ca);
                let dist;
                if (s.kind === 2) {
                    // Crisp 8-sided octagonal portal
                    const d45 = (rx + ry) * 0.70710678;
                    dist = Math.max(rx, ry, d45);
                } else {
                    dist = Math.max(rx, ry);
                }
                const radius = s.age * expandSpeed;
                const offset = Math.abs(dist - radius);
                if (offset > lineWidth) continue;
                const tBand = 1.0 - offset / lineWidth;
                const band = tBand * tBand * (3 - 2 * tBand);
                const cornerAccent = 1.0 + 0.20 * Math.max(0, 1.0 - Math.abs(rx - ry));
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
     * patternMandalaBloom — sacred-geometry rosette & star-polygon mandalas opening and
     * counter-rotating on the beat across the full curved wall in physical proportions.
     */
    patternMandalaBloom(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const centerX = (cols - 1) / 2;
        const centerY = (rows - 1) / 2;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : 1.0;

        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const shapes = this._ensureExpandingShapes('mandala', m.animTime, 1.45, 4.6, 4, (s, i) => {
            const seed = (s.serial ?? i) + 1;
            const h = (((seed * 2654435761) >>> 0) % 1000) / 1000;
            s.petals = [5, 6, 8, 12][seed % 4];
            s.spin = (seed % 2 === 0 ? 1 : -1) * (0.32 + h * 0.30);
            s.sharp = 1.8 + (seed % 3) * 0.55;
        });
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const expandSpeed = 2.75 + bass * 1.45 + m.kick * 0.5;
        const maxR = Math.hypot(centerX * layoutScale, centerY * tileAspect);
        const beatTwist = m.smoothStep * 0.22;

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
                if (dist > radius + 1.5) continue;

                const dir = s.spin >= 0 ? 1 : -1;
                const petalAngle = s.petals * theta + s.spin * m.flow + dir * beatTwist;
                const petalRaw = Math.cos(petalAngle);
                const innerStar = Math.cos(s.petals * 0.5 * theta - s.spin * m.flow * 0.8);
                const petal = Math.pow(Math.max(0, petalRaw * 0.5 + 0.5), s.sharp);
                const contourR = radius * (0.66 + 0.34 * petal);
                const contourBand = Math.exp(-Math.abs(dist - contourR) * 0.82);
                const filigree = Math.exp(-Math.abs(dist - radius * 0.45) * 0.9) * Math.max(0, innerStar) * 0.55;
                const lifeFade = Math.pow(1.0 - (s.age / s.life), 0.8);
                const scaleFill = Math.min(1, radius / Math.max(1, maxR) + 0.38);
                const intensity = Math.min(1, (contourBand * (0.45 + 0.55 * petal) + filigree) * lifeFade * scaleFill);
                if (intensity < 0.015) continue;
                this._resolveLedTone(color, s.serial ?? i, contourBand * petal * lifeFade, tone);
                r += tone.r * intensity;
                g += tone.g * intensity;
                b += tone.b * intensity;
            }
            this._writeLedAccum(panel, r, g, b);
        }
    }

    /**
     * patternRippleRain — beat-accented geometric ripples (circles, diamonds, hexagons)
     * blooming and interfering across the wall in 1:1 physical tile aspect.
     */
    patternRippleRain(color, time, audioData) {
        const cols = this.ledCols || 21;
        const rows = this.ledRows || 10;
        const tileAspect = 0.92;

        const m = this._ledMusicState(time, audioData);
        const shapes = this._ensureExpandingShapes('rain', m.animTime, 0.36, 2.6, 9, (s, i) => {
            const seed = ((s.serial ?? i) + 1) | 0;
            const hx = (((seed * 2246822519) >>> 0) % 10000) / 10000;
            const hy = (((seed * 3266489917 + 1013904223) >>> 0) % 10000) / 10000;
            s.x = (0.06 + hx * 0.88) * (cols - 1);
            s.y = (0.10 + hy * 0.80) * (rows - 1);
            s.form = seed % 3; // 0 = circle, 1 = diamond, 2 = hexagon
        });
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const expandSpeed = (cols > 28 ? 8.8 : 5.4) + bass * 3.2 + m.kick * 1.4;
        const ringWidth = (cols > 28 ? 1.2 : 0.85) + m.kick * 0.18;

        for (let p = 0; p < this.ledPanels.length; p++) {
            const panel = this.ledPanels[p];
            let r = 0, g = 0, b = 0;
            for (let i = 0; i < shapes.length; i++) {
                const s = shapes[i];
                if (s.age < 0 || s.age > s.life) continue;
                const ax = Math.abs(panel.col - s.x);
                const ay = Math.abs(panel.row - s.y) * tileAspect;
                let dist;
                if (s.form === 1) {
                    dist = (ax + ay) * 0.76;
                } else if (s.form === 2) {
                    dist = Math.max(ax * 0.8660254 + ay * 0.5, ay);
                } else {
                    dist = Math.sqrt(ax * ax + ay * ay);
                }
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
        // Hypnotic 3D perspective portal tunnel whose cross-section morphs smoothly across bars
        // between architectural square, diamond, hexagonal, and circular infinity chambers.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const halfW = Math.max(1, centerX);
        const halfH = Math.max(1, centerY);
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        // Smoothly cycle tunnel geometry every 2 bars: square -> diamond -> hexagon -> circle
        const morphPos = ((m.beats / 8) % 4 + 4) % 4;
        const formA = Math.floor(morphPos);
        const formB = (formA + 1) % 4;
        const fBlend = morphPos - formA;
        const smoothBlend = fBlend * fBlend * (3 - 2 * fBlend);
        const vanishX = Math.sin(m.beats * Math.PI * 0.125) * 0.14;
        const vanishY = Math.cos(m.beats * Math.PI * 0.25) * 0.10;
        const twistRate = Math.sin(m.beats * Math.PI / 16) * 0.42;
        const travel = m.beats * 1.15 + m.animTime * 1.35;

        const metric = (form, ax, ay, r) => {
            if (form === 0) return Math.max(ax, ay * 0.94);
            if (form === 1) return (ax + ay * 0.96) * 0.74;
            if (form === 2) return Math.max(ax * 0.8660254 + ay * 0.5, ay * 0.96);
            return r;
        };

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const sx = (panel.col - centerX) / halfW - vanishX;
            const sy = (panel.row - centerY) / halfH - vanishY;
            const r = Math.hypot(sx, sy);
            const twist = twistRate / Math.max(0.28, r + 0.18);
            const ct = Math.cos(twist), st = Math.sin(twist);
            const rx = Math.abs(sx * ct - sy * st);
            const ry = Math.abs(sx * st + sy * ct);

            const dA = metric(formA, rx, ry, r);
            const dB = metric(formB, rx, ry, r);
            const frameDist = dA + (dB - dA) * smoothBlend;

            const depthCoord = 1.72 / Math.max(0.13, frameDist + 0.07);
            const phase = depthCoord * 1.45 + travel;
            const rib = Math.pow(Math.max(0, Math.cos(phase)), 5.2);
            const portalIndex = Math.floor(phase / (Math.PI * 2)) & 1;
            const strut = Math.exp(-Math.pow(Math.abs(rx - ry), 2) / 0.03) * 0.30;
            const depthShade = Math.min(1.0, 0.20 + frameDist * 0.95);
            const coreGlow = Math.exp(-(r * r) / (0.055 + m.kick * 0.03)) * (0.30 + bass * 0.24 + m.kick * 0.22);
            const brightness = Math.min(1.0, rib * depthShade + strut * frameDist + coreGlow);
            this._resolveLedTone(color, portalIndex, rib * frameDist, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternKaleidoscope(color, time, audioData) {
        // True N-fold dihedral mirror kaleidoscope (6-, 8-, and 10-fold crystal symmetry)
        // folding beat-stepped geometric shards across wide curved walls.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : 1.05;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        const symmetry = [6, 8, 10, 8][(m.bar >> 1) % 4];
        const sector = (Math.PI * 2) / symmetry;
        const halfSector = sector * 0.5;
        const spin = m.flow * 0.36 + m.smoothStep * 0.18;
        const shardShift = m.smoothStep * 0.65;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const r = Math.hypot(dx, dy);
            let a = (((Math.atan2(dy, dx) + spin) % sector) + sector) % sector;
            if (a > halfSector) a = sector - a; // Mirror fold inside each crystal wedge

            const fx = r * Math.cos(a);
            const fy = r * Math.sin(a);
            const chevron = Math.cos((fx * 0.85 + fy * 1.35) - shardShift);
            const diamond = Math.sin((fx * 1.15 - fy * 1.65) + m.flow * 1.3);
            const ring = Math.cos(r * 0.72 - m.beats * 0.85);

            const ridgeA = Math.pow(Math.max(0, chevron * 0.55 + ring * 0.45), 1.7);
            const ridgeB = Math.pow(Math.max(0, diamond * 0.65 + chevron * 0.35), 2.1);
            const brightness = Math.min(1.0, (ridgeA * 0.78 + ridgeB * 0.52) * (0.88 + bass * 0.20 + m.kick * 0.16));
            const bandIdx = ridgeB > ridgeA * 0.85 ? 1 : 0;
            this._resolveLedTone(color, bandIdx, Math.max(0, brightness - 0.52), tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternDNAHelix(color, time, audioData) {
        // Smooth 3D braided helix ribbons with beat-traveling energy nodes and connecting rungs
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const turns = cols > 28 ? Math.PI * 6 : Math.PI * 4;
        const sigmaSq = cols > 28 ? 1.55 : 0.95;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        const twistPhase = m.flow * 1.85 + m.smoothStep * 0.24;
        const ampScale = 0.37 + 0.06 * Math.sin(m.beats * Math.PI * 0.5) + m.kick * 0.04;
        const amp = (rows - 1) * Math.min(0.45, ampScale);
        const midY = (rows - 1) * 0.5;
        const pulseTravel = m.beats * 1.5;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const u = panel.col / Math.max(1, cols - 1);
            const phase = u * turns - twistPhase;
            const s = Math.sin(phase);
            const zFront = Math.cos(phase);
            const y1 = midY + s * amp;
            const y2 = midY - s * amp;

            const d1 = panel.row - y1;
            const d2 = panel.row - y2;
            const beatPacket = 0.78 + 0.28 * Math.pow(Math.max(0, Math.cos(u * Math.PI * 4 - pulseTravel)), 4);
            const strand1 = Math.exp(-(d1 * d1) / sigmaSq) * (0.60 + 0.40 * Math.max(0, zFront)) * beatPacket;
            const strand2 = Math.exp(-(d2 * d2) / sigmaSq) * (0.60 + 0.40 * Math.max(0, -zFront)) * beatPacket;

            const rungMask = Math.pow(Math.max(0, Math.cos(phase * 3)), 9);
            const between = (panel.row >= Math.min(y1, y2) - 0.45 && panel.row <= Math.max(y1, y2) + 0.45) ? 1 : 0;
            const rung = rungMask * between * (0.36 + bass * 0.24 + m.kick * 0.16);

            const brightness = Math.min(1.0, Math.max(strand1, strand2, rung));
            const strandIdx = strand2 > strand1 ? 1 : 0;
            this._resolveLedTone(color, strandIdx, Math.max(0, brightness - 0.62), tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternInfinityLoop(color, time, audioData) {
        // Hypnotic parametric Lissajous & harmonograph ribbons that evolve smoothly across musical
        // phrases (figure-8 -> 3:2 trefoil knot -> 4:3 harmonic weave) with dual counter-chasing comets.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const m = this._ledMusicState(time, audioData);
        const t = m.flow * 1.75;
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const scaleX = cols > 28 ? (cols - 1) * 0.45 : (cols - 1) * 0.43;
        const scaleY = (rows - 1) * 0.40;
        const tube = (cols > 28 ? 2.15 : 1.20) + m.kick * 0.22;
        const tubeSq = tube * tube;
        const cx = (cols - 1) * 0.5;
        const cy = (rows - 1) * 0.5;
        const samples = 56;
        const xs = (this._infinityX && this._infinityX.length === samples) ? this._infinityX : (this._infinityX = new Float32Array(samples));
        const ys = (this._infinityY && this._infinityY.length === samples) ? this._infinityY : (this._infinityY = new Float32Array(samples));

        // Phrase-locked harmonic ratios with smooth cross-blend near phrase boundaries
        const knotMode = (m.bar >> 1) % 3;
        const freqX = knotMode === 0 ? 1 : (knotMode === 1 ? 2 : 3);
        const freqY = knotMode === 0 ? 2 : (knotMode === 1 ? 3 : 2);
        const delta = m.beats * 0.22;

        for (let i = 0; i < samples; i++) {
            const lt = t - i * 0.062;
            if (knotMode === 0) {
                const sinLt = Math.sin(lt);
                const denom = 1 + sinLt * sinLt * 0.45;
                xs[i] = cx + (scaleX * Math.cos(lt)) / denom;
                ys[i] = cy + (scaleY * 1.55 * sinLt * Math.cos(lt + 0.18 * Math.sin(delta))) / denom;
            } else {
                xs[i] = cx + scaleX * Math.sin(freqX * lt + delta * 0.5);
                ys[i] = cy + scaleY * Math.sin(freqY * lt);
            }
        }

        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;
        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const pc = panel.col, pr = panel.row;
            let bestBright = 0;
            let bestHead = 0;
            let bestStrand = 0;
            for (let i = 0; i < samples; i++) {
                // Primary comet + mirrored counter-orbiting twin for balanced symmetry
                for (let twin = 0; twin < 2; twin++) {
                    const tx = twin === 0 ? xs[i] : (cols - 1 - xs[i]);
                    const ty = twin === 0 ? ys[i] : (rows - 1 - ys[i]);
                    const dx = pc - tx;
                    const dy = (pr - ty) * 0.92;
                    const dSq = dx * dx + dy * dy;
                    if (dSq >= tubeSq) continue;
                    const radial = 1.0 - Math.sqrt(dSq) / tube;
                    const trailFade = 1.0 - (i / samples) * 0.72;
                    const bVal = radial * radial * (3 - 2 * radial) * trailFade;
                    if (bVal > bestBright) {
                        bestBright = bVal;
                        bestHead = Math.max(0, 1.0 - i / 10) * radial;
                        bestStrand = twin;
                    }
                }
            }
            const brightness = Math.min(1.0, bestBright * (0.94 + bass * 0.18 + m.kick * 0.14));
            this._resolveLedTone(color, bestStrand, bestHead, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }

    patternPlasma(color, time, audioData) {
        // Hypnotic cymatic standing-wave interference contours (Chladni nodal geometry)
        // morphing across musical phrases while respecting monochrome, colourLock, and own-hue plasma.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const cx = (cols - 1) * 0.5;
        const cy = (rows - 1) * 0.5;
        const scaleX = cols > 28 ? 0.095 : 0.14;
        const scaleY = 0.16;
        const m = this._ledMusicState(time, audioData);
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());

        const modePair = (m.bar >> 1) % 3;
        const kx = modePair === 0 ? 1.15 : (modePair === 1 ? 1.45 : 0.90);
        const ky = modePair === 0 ? 1.35 : (modePair === 1 ? 0.95 : 1.55);
        const phase = m.flow * 1.15 + m.smoothStep * 0.18;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = (panel.col - cx) * scaleX;
            const y = (panel.row - cy) * scaleY;
            const r = Math.sqrt(x * x + y * y);
            const v1 = Math.cos(x * kx * 2.1 + phase) * Math.cos(y * ky * 2.1 - phase * 0.75);
            const v2 = Math.sin((x + y) * 1.25 - phase * 0.9);
            const v3 = Math.cos(r * 2.35 - m.beats * 0.72);
            const val = (v1 * 0.45 + v2 * 0.28 + v3 * 0.27);
            // Crisp cymatic nodal ridges + undulating harmonic field
            const ridge = Math.exp(-Math.abs(val) * 3.2);
            const wave = Math.sin(val * Math.PI) * 0.5 + 0.5;
            const sculpt = 0.34 + 0.66 * Math.max(wave * 0.85, ridge);

            if (this.ledMonochrome) {
                scratch.r = sculpt; scratch.g = sculpt; scratch.b = sculpt;
            } else if (this.colorLockActive && color) {
                const hot = Math.max(0, sculpt - 0.76) * 0.95;
                scratch.r = Math.min(1, color.r * sculpt + hot);
                scratch.g = Math.min(1, color.g * sculpt + hot);
                scratch.b = Math.min(1, color.b * sculpt + hot);
            } else {
                const hueShift = val * Math.PI + m.flow * 0.35;
                scratch.r = (Math.sin(hueShift) * 0.5 + 0.5) * sculpt + ridge * 0.16;
                scratch.g = (Math.sin(hueShift + 2.094) * 0.5 + 0.5) * sculpt + ridge * 0.16;
                scratch.b = (Math.sin(hueShift + 4.188) * 0.5 + 0.5) * sculpt + ridge * 0.16;
                scratch.r = Math.min(1, scratch.r);
                scratch.g = Math.min(1, scratch.g);
                scratch.b = Math.min(1, scratch.b);
            }
            this.updateLEDPanel(panel, scratch, 0.94);
        }
    }

    patternAurora(color, time, audioData) {
        // Multi-harmonic borealis curtains & vertical corona rays gently undulating with the bar
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerY = (rows - 1) * 0.46;
        const bandHalf = Math.max(2.2, rows * 0.28);
        const xScale = cols > 28 ? 0.11 : 0.20;
        const m = this._ledMusicState(time, audioData);
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());
        const tFlow = m.animTime;
        const barSwell = 1.0 + 0.12 * Math.sin(m.beats * Math.PI * 0.5) + m.kick * 0.10;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = panel.col;
            const y = panel.row;
            const wave = Math.sin(x * xScale + tFlow * 0.9) * (rows * 0.20)
                + Math.sin(x * xScale * 2.3 - tFlow * 1.45) * (rows * 0.10);
            const dy = y - (centerY + wave);
            // Asymmetric borealis curtain: crisp lower ribbon edge, taller shimmering upper veil
            const normDist = dy >= 0 ? dy / (bandHalf * 1.35 * barSwell) : -dy / (bandHalf * 0.78 * barSwell);
            const curtain = Math.max(0, 1.0 - normDist);
            const rayPillar = 0.76 + 0.24 * Math.pow(Math.max(0, Math.cos(x * xScale * 3.1 - m.beats * 0.35)), 3);
            const shimmer = 0.80 + 0.20 * Math.sin(x * 0.45 + y * 0.35 - tFlow * 2.1);
            const brightness = Math.min(1.0, curtain * curtain * shimmer * rayPillar);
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

    patternRainbowRave(_color, time, audioData) {
        // Prismatic geometric diamond & chevron refraction lattice cycling smoothly on the beat
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 10;
        const cx = (cols - 1) * 0.5;
        const cy = (rows - 1) * 0.5;
        const scaleX = Math.min(1, 21 / cols);
        const m = this._ledMusicState(time, audioData);
        const panels = this.ledPanels;
        const scratch = this._ledColor || (this._ledColor = new BABYLON.Color3());

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = Math.abs(panel.col - cx) * scaleX;
            const dy = Math.abs(panel.row - cy);
            const facetCoord = (dx * 0.065 + dy * 0.085);
            const hue = ((facetCoord - m.flow * 0.32 - m.smoothStep * 0.05) % 1.0 + 1.0) % 1.0;
            const h = hue * 6;
            const x = 1 - Math.abs(h % 2 - 1);
            if (h < 1) { scratch.r = 1; scratch.g = x; scratch.b = 0; }
            else if (h < 2) { scratch.r = x; scratch.g = 1; scratch.b = 0; }
            else if (h < 3) { scratch.r = 0; scratch.g = 1; scratch.b = x; }
            else if (h < 4) { scratch.r = 0; scratch.g = x; scratch.b = 1; }
            else if (h < 5) { scratch.r = x; scratch.g = 0; scratch.b = 1; }
            else { scratch.r = 1; scratch.g = 0; scratch.b = x; }

            const lattice = 0.62 + 0.38 * Math.cos((dx - dy) * 0.85 + m.beats * 0.9);
            this.updateLEDPanel(panel, scratch, lattice);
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
        // Beat-locked geometric shockwave fronts (alternating circles, diamonds, and hexagons)
        // sweeping all the way to the outer wings of wide curved walls.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const tileAspect = cols > 28 ? 0.92 : 1.6;
        const maxSpan = Math.hypot(centerX, centerY * tileAspect) * 1.15;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const ringCount = 4;
        const waveSpacing = maxSpan / ringCount;
        const ringWidth = (cols > 28 ? 2.15 : 1.55) + m.kick * 0.35;
        const travel = m.beats * (waveSpacing * 0.85) + m.animTime * (cols > 28 ? 5.5 : 3.8);
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const ax = Math.abs(panel.col - centerX);
            const ay = Math.abs(panel.row - centerY) * tileAspect;
            const dCircle = Math.sqrt(ax * ax + ay * ay);
            const dDiamond = (ax + ay) * 0.78;
            const dHex = Math.max(ax * 0.8660254 + ay * 0.5, ay);

            let brightness = 0;
            let bestRing = 0;
            for (let i = 0; i < ringCount; i++) {
                const waveTot = travel + i * waveSpacing;
                const wavePos = ((waveTot % maxSpan) + maxSpan) % maxSpan;
                const gen = Math.floor(waveTot / maxSpan) + i;
                const kind = ((gen % 3) + 3) % 3;
                const dist = kind === 1 ? dDiamond : (kind === 2 ? dHex : dCircle);
                const ringDist = Math.abs(dist - wavePos);
                if (ringDist < ringWidth) {
                    const tBand = 1.0 - ringDist / ringWidth;
                    const fade = Math.pow(Math.max(0, 1.0 - wavePos / maxSpan), 0.70);
                    const bVal = tBand * tBand * (3 - 2 * tBand) * fade * (0.92 + bass * 0.14);
                    if (bVal > brightness) {
                        brightness = bVal;
                        bestRing = gen & 1;
                    }
                }
            }
            this._resolveLedTone(color, bestRing, Math.max(0, brightness - 0.52), tone);
            this.updateLEDPanel(panel, tone, Math.min(1, brightness));
        }
    }
    
    patternPulseStar(color, time, audioData) {
        // Beat-morphing sacred star polygon (5, 6, 8, and 10 points across bars) with
        // counter-rotating inner star corona and anti-aliased rays spanning wide walls.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const layoutScale = Math.min(1, 21 / cols);
        const tileAspect = cols > 28 ? 0.92 : 1.5;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const beatBreath = 0.5 + 0.5 * Math.cos(m.beatFrac * Math.PI * 2);
        const pulse = m.safe ? (0.45 + 0.25 * Math.sin(m.animTime * 1.8)) : (0.35 + 0.65 * Math.max(beatBreath * 0.65, m.kick));
        const rotation = m.flow * 0.38 + m.smoothStep * 0.20;
        const numPoints = [5, 6, 8, 6][(m.bar >> 1) % 4];
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = (panel.col - centerX) * layoutScale;
            const dy = (panel.row - centerY) * tileAspect;
            const baseAngle = Math.atan2(dy, dx);
            const dist = Math.sqrt(dx * dx + dy * dy);

            const lobe = Math.pow((Math.cos((baseAngle + rotation) * numPoints) + 1) * 0.5, 2.1);
            const subLobe = Math.pow((Math.cos((baseAngle - rotation * 0.75) * numPoints * 2) + 1) * 0.5, 2.8) * 0.52;
            const innerRadius = 2.0 + pulse * 1.5 + bass * 0.85;
            const outerRadius = 7.6 + pulse * 4.0 + bass * 1.4;
            const starRadius = innerRadius + (outerRadius - innerRadius) * Math.max(lobe, subLobe);

            let brightness = 0;
            if (dist < starRadius) {
                const tRad = 1.0 - dist / starRadius;
                brightness = Math.pow(tRad, 0.74) * (0.60 + pulse * 0.40);
            }
            // Crisp geometric star outline ring
            const rim = Math.exp(-Math.abs(dist - starRadius * 0.92) * 1.15) * 0.45 * (0.5 + lobe * 0.5);
            const core = Math.exp(-(dist * dist) / 4.2) * (0.45 + bass * 0.30);
            brightness = Math.min(1.0, brightness + rim + core);
            this._resolveLedTone(color, lobe >= subLobe ? 0 : 1, core + rim * 0.5, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternRadialPulse(color, time, audioData) {
        // Hypnotic counter-rotating polar turbine & searchlight corona with beat-stepped sectors
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const tileAspect = cols > 28 ? 0.92 : 1.8;
        const maxSpan = Math.hypot(centerX, centerY * tileAspect) * 1.12;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const numRays = 12;
        const rayRotation = m.flow * 0.30 + m.smoothStep * (Math.PI / numRays) * ((m.bar & 1) ? 1 : -1);
        const pulseDist = ((m.beats * (maxSpan * 0.34) + m.animTime * 3.2) % maxSpan + maxSpan) % maxSpan;
        const pulseDist2 = ((pulseDist + maxSpan * 0.5) % maxSpan);
        const pulseWidth = cols > 28 ? 3.3 : 2.1;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const dx = panel.col - centerX;
            const dy = (panel.row - centerY) * tileAspect;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const twist = dist * 0.045 * Math.sin(m.beats * Math.PI * 0.25);
            const angle = Math.atan2(dy, dx) + rayRotation + twist;

            const rayComb = Math.pow(Math.max(0, Math.cos(angle * numRays * 0.5)), 5.5);
            const d1 = Math.abs(dist - pulseDist);
            const d2 = Math.abs(dist - pulseDist2);
            const band1 = d1 < pulseWidth ? (1.0 - d1 / pulseWidth) * Math.max(0.22, 1.0 - pulseDist / maxSpan) : 0;
            const band2 = d2 < pulseWidth ? (1.0 - d2 / pulseWidth) * Math.max(0.22, 1.0 - pulseDist2 / maxSpan) * 0.72 : 0;
            const pulseBand = Math.max(band1, band2);
            const core = Math.exp(-(dist * dist) / 5.5);
            const brightness = Math.min(1.0, rayComb * (0.24 + pulseBand * 0.86) + pulseBand * 0.30 + core * (0.82 + bass * 0.20 + m.kick * 0.15));
            const sector = Math.floor(((angle / (Math.PI * 2)) % 1 + 1) * numRays) & 1;
            this._resolveLedTone(color, sector, core * 0.8 + pulseBand * 0.5, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternWaveCollide(color, time, audioData) {
        // Beat-synchronized converging chevron & curtain waves colliding at stage center
        // every two beats, launching an expanding diamond halo back across the room.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const centerX = (cols - 1) * 0.5;
        const centerY = (rows - 1) * 0.5;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        const halfSpan = centerX + 3;
        const cycle = ((m.beats * 0.5 + m.animTime * 0.12) % 1 + 1) % 1; // 2-beat convergence cycle
        const chevronTilt = ((m.bar & 1) ? 1 : -1) * (cols > 28 ? 3.8 : 1.8);
        const wakeWidth = cols > 28 ? 4.4 : 2.3;
        const leadWidth = cols > 28 ? 1.7 : 1.05;

        const leftBase = cycle * (halfSpan * 1.18) - 2;
        const meetDist = Math.abs(leftBase - centerX);
        const impact = Math.exp(-(meetDist * meetDist) / (cols > 28 ? 16 : 6.5));
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());
        const panels = this.ledPanels;

        for (let p = 0; p < panels.length; p++) {
            const panel = panels[p];
            const x = panel.col;
            const sy = (panel.row - centerY) / Math.max(1, centerY);
            const ny = Math.abs(sy);
            const chevronOffset = (1 - ny) * chevronTilt;

            const leftWave = leftBase + chevronOffset;
            const rightWave = (cols - 1) - leftBase - chevronOffset;

            const dl = x - leftWave;
            const leftCurtain = dl <= 0
                ? Math.exp(dl / wakeWidth) * 0.78
                : Math.exp(-(dl * dl) / (leadWidth * leadWidth));

            const dr = rightWave - x;
            const rightCurtain = dr <= 0
                ? Math.exp(dr / wakeWidth) * 0.78
                : Math.exp(-(dr * dr) / (leadWidth * leadWidth));

            const centerDx = Math.abs(x - centerX) / (cols > 28 ? 6.8 : 3.3);
            const diamondDist = centerDx + ny * 0.85;
            const splash = impact * Math.exp(-(diamondDist * diamondDist) * 1.35) * (0.95 + bass * 0.25 + m.kick * 0.2);
            const curtain = Math.max(leftCurtain, rightCurtain) * (1.0 - ny * 0.20);
            const brightness = Math.min(1.0, Math.max(curtain, splash));
            const sideIdx = rightCurtain > leftCurtain ? 1 : 0;
            this._resolveLedTone(color, sideIdx, splash, tone);
            this.updateLEDPanel(panel, tone, brightness);
        }
    }
    
    patternCellularPulse(color, time, audioData) {
        // Beat-choreographed metaball & sacred-contour cells that orbit, fuse into glowing
        // liquid bridges, and invert into crisp equipotential rings across wide walls.
        const cols = this.ledCols || 28;
        const rows = this.ledRows || 8;
        const wideScale = Math.max(1, cols / 21);
        const yScale = cols > 28 ? (10 / rows) * 2 * wideScale : 2;
        const m = this._ledMusicState(time, audioData);
        const bass = (audioData && audioData.hasAudio) ? audioData.bass : 0;

        if (!this._cellularCenters || this._cellularCenters.length !== 5) {
            this._cellularCenters = Array.from({ length: 5 }, () => ({ x: 0, y: 0, pulse: 0 }));
        }
        const cells = this._cellularCenters;
        const orbit = m.flow * 0.58 + m.smoothStep * 0.16;
        const beatBreath = 0.5 + 0.5 * Math.cos(m.beatFrac * Math.PI * 2);

        cells[0].x = cols * 0.22 + Math.sin(orbit * 0.9) * 3.4 * wideScale;
        cells[0].y = rows * 0.30 + Math.cos(orbit * 1.1) * 2.1;
        cells[1].x = cols * 0.78 + Math.sin(orbit * 1.05 + 1.2) * 3.4 * wideScale;
        cells[1].y = rows * 0.30 + Math.cos(orbit * 0.85 + 1.2) * 2.1;
        cells[2].x = cols * 0.22 + Math.sin(orbit * 0.78 + 2.4) * 3.4 * wideScale;
        cells[2].y = rows * 0.70 + Math.cos(orbit * 1.2 + 2.4) * 2.1;
        cells[3].x = cols * 0.78 + Math.sin(orbit * 1.15 + 3.6) * 3.4 * wideScale;
        cells[3].y = rows * 0.70 + Math.cos(orbit * 0.95 + 3.6) * 2.1;
        // Fifth central nucleus weaving figure-8 bridges between the outer 4 cells
        cells[4].x = cols * 0.50 + Math.sin(orbit * 0.72) * 4.8 * wideScale;
        cells[4].y = rows * 0.50 + Math.sin(orbit * 1.44) * 2.3;

        for (let i = 0; i < cells.length; i++) {
            const ph = Math.sin(m.flow * 2.2 + i * 1.25) * 0.5 + 0.5;
            cells[i].pulse = 0.45 + 0.35 * ph + 0.20 * Math.max(beatBreath * 0.6, m.kick);
        }

        const contourBand = (m.bar & 1) === 1;
        const tone = this._ledColor2 || (this._ledColor2 = new BABYLON.Color3());

        for (let panelIndex = 0; panelIndex < this.ledPanels.length; panelIndex++) {
            const panel = this.ledPanels[panelIndex];
            let field = 0;
            let domIdx = 0;
            let domVal = 0;

            for (let i = 0; i < cells.length; i++) {
                const cell = cells[i];
                const dx = panel.col - cell.x;
                const dy = (panel.row - cell.y) * yScale;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const radius = (3.4 + cell.pulse * 3.2 + bass * 0.8) * wideScale;
                if (dist < radius) {
                    const t = 1.0 - dist / radius;
                    const contrib = t * t * (3 - 2 * t) * (0.65 + cell.pulse * 0.55);
                    field += contrib;
                    if (contrib > domVal) {
                        domVal = contrib;
                        domIdx = i;
                    }
                }
            }

            // Alternate bars emphasize luminous equipotential contour rings vs glowing merged cores
            const ringAccent = contourBand
                ? Math.exp(-Math.pow(field - 0.62, 2) / 0.055) * 0.55
                : 0;
            const brightness = Math.min(1.0, field * (contourBand ? 0.76 : 0.95) + ringAccent);
            this._resolveLedTone(color, domIdx & 1, Math.max(0, brightness - 0.58), tone);
            this.updateLEDPanel(panel, tone, brightness);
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
        const wideScale = Math.min(1, 21 / cols);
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
        const turn = (step % 8) * (Math.PI / 8);
        const ct = Math.cos(turn), st = Math.sin(turn);
        for (let i = 0; i < panels.length; i++) {
            const panel = panels[i];
            const x = (panel.col - cx) * wideScale, y = panel.row - cy;
            const rx = Math.abs(x * ct - y * st), ry = Math.abs(x * st + y * ct);
            const radius = 2 + (step % 4) * 1.5;
            let shape;
            if (program === 0) shape = Math.max(0, 1 - Math.abs(Math.hypot(x * 0.8, y) - radius));
            else if (program === 1) shape = Math.max(0, 1 - Math.abs(Math.max(rx * 0.72, ry) - radius * 0.68));
            else if (program === 2) {
                const hex = Math.max(Math.abs(x) * 0.72 + Math.abs(y) * 0.5, Math.abs(y));
                shape = Math.max(0, 1 - Math.abs(hex - radius * 0.78));
            } else if (program === 3) shape = Math.max(0, 1 - Math.abs(Math.abs(x) * 0.52 + Math.abs(y) - radius));
            else if (program === 4) {
                const r = Math.hypot(x * 0.85, y);
                const ang = Math.atan2(y, x * 0.85) + step * 0.45;
                const starR = (2.2 + (step % 3) * 1.1) * (0.72 + 0.28 * Math.cos(ang * 5));
                shape = Math.max(0, 1 - Math.abs(r - starR));
            } else if (program === 5) shape = Math.max(0, 1 - Math.abs(y - Math.sin(x * 0.48 + step * 0.65) * 2.6));
            else if (program === 6) {
                const chevron = Math.abs(x) * 0.45 + y * ((step & 2) ? 1 : -1);
                shape = Math.max(0, 1 - Math.abs(chevron - ((step % 4) - 1.5) * 1.6));
            } else shape = Math.max(0, 1 - Math.abs(Math.abs(x * 0.62) - Math.abs(y) - (step % 3)));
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
        const ASPECT = cols > 28 ? 0.92 * (21 / cols) : 1.2;
        const flip = (bar & 1) ? -1 : 1;
        // Tone 2 = white-hot, 1 = the accent colour, 0 = the wall colour. At the top of a flash only
        // the even shapes go white-hot, so the wall colour (and the accent) stays visible on the rest.
        const tn = (parity) => (hot && (parity & 1) === 0 ? 2 : (multi ? (parity & 1) : 0));
        const prog = wh.program;

        if (prog === 0) {
            // CHEVRON BARS: symmetric angled portals marching outward/inward on the beat.
            const spacing = en > 0.6 ? 5 : 6;
            const width = en > 0.5 ? 2 : 1.4;
            const pos = beats * 1.15 * flip;
            const slant = ((bar & 2) ? -0.55 : 0.55);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const u = Math.abs(panel.col - cx) + Math.abs(panel.row - cy) * slant - pos;
                const m = ((u % spacing) + spacing) % spacing;
                if (m >= width) continue;
                const id = Math.floor(u / spacing);
                const on = ((id & 1) === (sb & 1));
                fresh[panel.row * cols + panel.col] = on ? lit : lo;
                ft[panel.row * cols + panel.col] = tn(id);
            }
        } else if (prog === 1) {
            // SYMMETRIC MOSAIC: mirrored architectural glyphs igniting on the beat across the wall.
            const mod = wh.mod;
            mod.fill(0);
            const halfModCols = Math.ceil(wh.modCols / 2);
            const count = 2 + Math.floor(en * 4);
            for (let b = sb; b >= sb - 1; b--) {
                for (let k = 0; k < count; k++) {
                    const mc = Math.floor(this._ugHash(b * 7.31 + k * 13.7 + 0.5) * halfModCols);
                    const mr = Math.floor(this._ugHash(b * 11.17 + k * 5.9 + 0.3) * wh.modRows);
                    const level = b === sb ? lit : lo * 0.9;
                    const leftIdx = mr * wh.modCols + mc;
                    const rightIdx = mr * wh.modCols + (wh.modCols - 1 - mc);
                    if (level > mod[leftIdx]) mod[leftIdx] = level;
                    if (level > mod[rightIdx]) mod[rightIdx] = level;
                }
            }
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const mc = Math.floor(panel.col / 3), mr = Math.floor(panel.row / 2);
                const mi = mr * wh.modCols + mc;
                const idx = panel.row * cols + panel.col;
                fresh[idx] = mod[mi];
                ft[idx] = tn(mc + mr);
            }
        } else if (prog === 2 || prog === 4) {
            // POLYGON RINGS (2: hexagons/circles expanding) and DIAMONDS/OCTAGONS (4: collapsing), one per beat.
            const collapse = prog === 4;
            const maxR = Math.hypot(cx * ASPECT, cy) + 1;
            const hexStyle = (bar & 1) === 1;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const ax = Math.abs(panel.col - cx) * ASPECT, ay = Math.abs(panel.row - cy);
                let d;
                if (collapse) {
                    d = hexStyle ? Math.max(ax, ay, (ax + ay) * 0.7071) : ax + ay * 1.15;
                } else {
                    d = hexStyle ? Math.max(ax * 0.866 + ay * 0.5, ay) : Math.hypot(ax, ay);
                }
                let best = 0, bestTone = 0;
                for (let k = 0; k < 3; k++) {
                    const age = (beats / stride - (sb - k));       // stepped beats since this ring was born
                    const r = collapse ? maxR * 1.3 * (1 - age / 3) : age * (maxR / 3);
                    const thick = 1.0 + 0.5 * en;
                    const off = Math.abs(d - r);
                    if (off >= thick) continue;
                    const v = (1 - off / thick) * (k === 0 ? lit : lo * (1 - k * 0.3));
                    if (v > best) { best = v; bestTone = tn(sb - k); }
                }
                if (best > 0) { fresh[panel.row * cols + panel.col] = best; ft[panel.row * cols + panel.col] = bestTone; }
            }
        } else if (prog === 3) {
            // WAVE SLATS: horizontal harmonic ribbons that undulate and step on the beat.
            const spacing = 3;
            const pos = beats * 0.75 * flip;
            const waveAmp = 0.85 * Math.sin(beats * Math.PI * 0.25);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const xNorm = (panel.col - cx) / Math.max(1, cx);
                const u = panel.row - pos + Math.cos(xNorm * Math.PI * 2) * waveAmp;
                const m = ((u % spacing) + spacing) % spacing;
                if (m >= 1.05) continue;
                const id = Math.floor(u / spacing);
                const idx = panel.row * cols + panel.col;
                fresh[idx] = ((id & 1) === (sb & 1)) ? lit : lo;
                ft[idx] = tn(id);
            }
        } else if (prog === 5) {
            // PRISM SCAN: symmetric dual cross-hairs / X-prism sweeping across the wall once per bar.
            const sweep = (beats / 4 - bar);                      // 0..1 across the bar
            const spanX = (flip > 0 ? sweep : 1 - sweep) * cx;
            const y = ((beats / 8) % 1) * (rows - 1);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const idx = panel.row * cols + panel.col;
                const distSymX = Math.abs(Math.abs(panel.col - cx) - spanX);
                const vx = Math.max(0, 1 - distSymX / 1.15);
                const vy = en > 0.35 ? Math.max(0, 1 - Math.abs(panel.row - y) / 0.95) : 0;
                const v = Math.max(vx, vy * 0.85);
                if (v > 0) { fresh[idx] = v * lit; ft[idx] = tn(vx >= vy ? 0 : 1); }
            }
        } else if (prog === 6) {
            // DIAMOND LATTICE: diagonal geometric tiles that invert smoothly every beat.
            // Half the wall is lit, cross-fading at constant coverage without a full-wall flash.
            const ramp = this._ugSmooth((beats / stride - sb) / 0.2);
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const gx = Math.floor((panel.col + panel.row) / 3);
                const gy = Math.floor((panel.col - panel.row + rows * 2) / 3);
                const parity = (gx + gy + sb) & 1;
                if (parity) continue;
                const idx = panel.row * cols + panel.col;
                fresh[idx] = lit * 0.9 * ramp;
                ft[idx] = tn(sb + (gx & 1));
            }
        } else {
            // STARBURST TURBINE: symmetric counter-sweeping geometric wedges around the centre.
            const wedges = en > 0.5 ? 3 : 2;
            const theta = (beats / 8) * Math.PI * 2 * flip;
            const width = 0.34 + 0.20 * fl;
            for (let p = 0; p < panels.length; p++) {
                const panel = panels[p];
                const dx = (panel.col - cx) * ASPECT, dy = panel.row - cy;
                const r = Math.hypot(dx, dy);
                const ang = Math.atan2(dy, dx) + r * 0.06 * flip;
                let best = 0, tone = 0;
                for (let w = 0; w < wedges; w++) {
                    const targetAng = theta + w * (Math.PI * 2 / wedges);
                    let d = Math.abs(ang - targetAng) % (Math.PI * 2);
                    if (d > Math.PI) d = Math.PI * 2 - d;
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
