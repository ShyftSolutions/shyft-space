import type { DeskLook, DeskLookError } from './desk-look';
import type { CustomObject } from './objects';
import type { Season } from './season';
import type { Comment, Pid, PointingOp, RefusalCode, TaskExtra } from './pointing';
import type { PastSummary, PointingReport } from './pointing-report';
import type { PointingPatch, PointingView } from './pointing-view';
import type { CareAction, CareTarget, CompanionError, PetColor, PetKind, PetView, PlantKind, PlantView } from './pets';
import type { Booking, ReservationApp } from './reservations';

/** The light index of a studio item: enough to list it; the full design comes from `GET /api/items`. */
export interface ItemInfo {
  id: string;
  name: string;
  group: string;
  season?: string;
  kind: string;
  by: string;
  version: number;
}

export type ViewMode = '2d' | '3d';

export type Team = 'blue' | 'orange';
export type Phase = 'lobby' | 'buy' | 'play' | 'roundEnd' | 'matchEnd';

export interface Look {
  shirt: string;
  hair: string;
  skin: string;
  /** Wardrobe ids (shared/wardrobe.ts). A missing part is the default one, so a 3-field look is today's character. */
  hairStyle?: string;
  face?: string;
  top?: string;
  bottom?: string;
  bottomColor?: string;
  shoes?: string;
  /** Absent means none. */
  accessory?: string;
  accessoryColor?: string;
  /** When set it replaces the parts, which are kept underneath. */
  outfit?: string;
  outfitColor?: string;
}

export type Layer = 'full' | 'body' | 'bottom' | 'top' | 'hair' | 'accessory';

/** What a player wears: the generated look, one uploaded sheet, or one sheet per layer. */
export type AvatarChoice =
  | { kind: 'built-in'; look: Look }
  | { kind: 'sheet'; id: string }
  | { kind: 'layers'; ids: Partial<Record<Layer, string>> };

export type StatusKind = 'available' | 'busy' | 'dnd';
/** Ready-made statuses beyond the three kinds; the server stores `kind: 'busy'` for each of them. */
export type StatusPreset = 'meeting' | 'focus' | 'lunch' | 'coffee' | 'away' | 'out';
/** The id of a status for display and effects: `preset ?? kind`. */
export type StatusId = StatusKind | StatusPreset;

export interface PlayerStatus {
  kind: StatusKind;
  preset?: StatusPreset;
  text?: string;
  /** One emoji that replaces the preset's icon. */
  emoji?: string;
  /** Set only by the server, on an automatic In a meeting. */
  auto?: true;
  /** Epoch ms when the status reverts to available. */
  until?: number;
}

export type LinkKind = 'conversation' | 'ambient';
export type LinkContext = 'open' | `area:${string}` | `desk:${string}` | `pod:${string}`;

export interface Link {
  peer: string;
  kind: LinkKind;
  context: LinkContext;
}

export interface ConversationInfo {
  id: string;
  members: string[];
  context: LinkContext;
  label: string;
  /** Present only for area meetings above the open-area cap: who may send video, most recent speaker first. */
  video?: string[];
  /** Members' running screen shares, oldest first. Omitted when there are none. */
  shares?: ShareInfo[];
  /** Player id → ink slot 0–7. Only when the conversation has a share. */
  ink?: Record<string, number>;
}

/** A running screen share, as the members of its conversation see it. */
export interface ShareInfo {
  shareId: string;
  sharer: string;
  startedAt: number;
  /** The share carries sound. */
  audio: boolean;
  /** The picture's size in pixels. */
  w: number;
  h: number;
  /** Others may draw on this share. Set by the sharer, on by default. */
  drawing: boolean;
}

export interface SpriteInfo {
  id: string;
  name: string;
  layer: Layer;
  author?: string;
  frameSize: 16 | 32;
  url: string;
}
export type SpriteIndex = SpriteInfo[];

export interface OfficeSnapshot {
  areas: { id: string; occupants: number; capacity?: number; restricted: boolean }[];
  pods: { id: string; mode: 'ambient' | 'cubicle' }[];
  desks: {
    id: string;
    owner?: { memberId: string; name: string; online: boolean; status?: PlayerStatus };
    locked: boolean;
  }[];
}

export interface Pose {
  x: number;
  y: number;
  /** Facing angle in radians; 0 = east, PI/2 = south (y grows downward). */
  a: number;
  mode: ViewMode;
  moving: boolean;
}

export interface PlayerState extends Pose {
  id: string;
  name: string;
  look: Look;
  memberId: string;
  avatar: AvatarChoice;
  status: PlayerStatus;
  mic: boolean;
  cam: boolean;
  /** Set while this person sits in a go-cart: only for show. Never saved. */
  cart?: true;
}

export type ChatScope = 'office' | 'nearby' | 'area' | 'desk';

export type NotifyKind =
  | 'knock' | 'knockResult' | 'ring' | 'ringResult' | 'wave' | 'deskInvite' | 'deskReset' | 'deskRemoved' | 'awayInfo' | 'error';

export type AdminOp =
  | { op: 'podMode'; podId: string; mode: 'ambient' | 'cubicle' }
  | { op: 'reloadSprites' }
  | { op: 'areaAllowed'; areaId: string; memberIds: string[] }
  | { op: 'building'; enabled: boolean }
  | { op: 'helper'; enabled: boolean }
  | { op: 'arena'; enabled: boolean };

export type ClientMsg =
  /**
   * `page`: a random UUID a page makes once per load and keeps in memory. `pageTry`: a whole number from 1, raised by one
   * for every socket that page opens. They only count together: with both, the server knows a page that comes back from a
   * second tab, and a late `join` from a newer one. Neither is ever passed on to anyone, saved or logged.
   */
  | { t: 'join'; name: string; look: Look; memberId?: string; avatar?: AvatarChoice; admin?: string; page?: string; pageTry?: number }
  /**
   * The first message of a page that shows only the reservation board, instead of `join`: the connection is never a person
   * in the office (no place, no People, no head count) and gets only the board. `memberId` and `name` are read only with
   * sign-in off, as `join` reads them; with sign-in on the owner and name are the signed-in account's.
   */
  | { t: 'board'; memberId?: string; name?: string }
  | ({ t: 'state' } & Pose)
  | { t: 'chat'; text: string; to?: 'nearby' | 'office' }
  | { t: 'media'; mic: boolean; cam: boolean; speaking?: boolean }
  | { t: 'rtc'; to: string; data: unknown }
  | ({ t: 'status'; resume?: true } & PlayerStatus)
  | { t: 'statusPrefs'; autoMeeting: boolean }
  | { t: 'avatar'; avatar: AvatarChoice }
  | { t: 'desk'; op: 'claim' | 'unclaim' | 'lock' | 'unlock'; deskId?: string }
  | { t: 'deskInvite'; memberId: string }
  | { t: 'walkToDesk'; deskId?: string }
  | { t: 'knock'; areaId: string }
  | { t: 'admit'; areaId: string; memberId: string; allow: boolean }
  | { t: 'ring'; to: string }
  | { t: 'ringReply'; from: string; accept: boolean }
  | { t: 'wave'; to: string; reply?: boolean }
  /** A jump: only for show (it changes no position and no rule). */
  | { t: 'jump' }
  /** Get into a go-cart or put it away: only for show (where the person may go, and how fast, stays the same). Refused in a match. */
  | { t: 'cart'; on: boolean }
  /** Office Arena: start, join or leave a match; the host begins, stops or resets it. */
  | { t: 'arena'; op: 'start' | 'join' | 'leave' | 'begin' | 'stop' | 'reset' }
  /** A shot along the aim angle `a`. The server decides what it hits. */
  | { t: 'fire'; a: number; seq: number }
  /** Buy a blaster or the vest during the buy phase. */
  | { t: 'buy'; item: string }
  /** Start sharing the screen, or (while sharing) update its size or sound; `on: false` stops. */
  | { t: 'share'; on: true; audio: boolean; w: number; h: number }
  | { t: 'share'; on: false }
  /** Pen points for a share: integers 0–10000 across its picture, as `[x, y, …]`. */
  | { t: 'ink'; shareId: string; strokeId: number; seq: number; pts: number[]; end?: true; keep?: true }
  | { t: 'inkClear'; shareId: string; scope: 'mine' | 'all' }
  | { t: 'inkAllow'; shareId: string; on: boolean }
  /** Jam Room: queue a song from a pasted link, remove one of your own, or skip the one playing. */
  | { t: 'jam'; op: 'add'; url: string }
  | { t: 'jam'; op: 'remove'; id: string }
  | { t: 'jam'; op: 'skip' }
  /** A listener's player reports the current track's length, in seconds. */
  | { t: 'jamTrack'; id: string; len: number }
  /** This listener's player cannot play the current track. */
  | { t: 'jamFail'; id: string }
  /** Set (or with null, reset) the look of the desk the sender holds. */
  | { t: 'deskLook'; look: DeskLook | null }
  /** Pets and plants (members only): adopt, change or send away your pet. */
  | { t: 'pet'; op: 'adopt'; kind: PetKind; color: PetColor; name: string }
  | { t: 'pet'; op: 'edit'; name?: string; color?: PetColor }
  | { t: 'pet'; op: 'remove' }
  /** Add, place, move, take back, rename or remove one of your plants. */
  | { t: 'plant'; op: 'add'; kind: PlantKind; name: string }
  | { t: 'plant'; op: 'place' | 'move' | 'unplace' | 'remove'; id: string }
  | { t: 'plant'; op: 'rename'; id: string; name: string }
  /** Look after a pet (by its owner's member id) or a plant; anyone standing next to it. */
  | { t: 'care'; target: CareTarget; action: CareAction }
  /** Reservation board: book a block of whole UTC hours, or cancel your own whole block (shared/reservations.ts `readReserve`).
   *  `req` is the sender's own number for the request, echoed in `reserveResult`. */
  | { t: 'reserve'; op: 'book'; app: string; start: number; hours: number; req: number }
  | { t: 'reserve'; op: 'cancel'; id: string; req: number }
  /** Pointing Room: one op on the board of the room the sender stands in (shared/pointing.ts `checkOp`). */
  | PointingClientMsg
  | ({ t: 'admin' } & AdminOp);

/** One address, or several, a page's calls may use to find a way to each other, with a login where it needs one. */
export type IceEntry = { urls: string | string[]; username?: string; credential?: string };

/** A booking as every client sees it: the app, the time, the first name, and the owner's member id (public already, via PlayerState). */
export type BookingView = Pick<Booking, 'id' | 'app' | 'name' | 'start' | 'hours' | 'owner'>;

/** The reservation board as a client joins it. */
export interface ReservationsWelcome {
  apps: ReservationApp[];
  bookings: BookingView[];
  /** The first name this connection books as; null for a guest, who can look but not book. */
  me: string | null;
  /** Set when the saved board was written by a newer version: shown, but nothing can be booked or cancelled this run. */
  readOnly?: true;
}

/** Why the server refused a `reserve` request. */
export type ReserveRefusal = 'app' | 'hours' | 'past' | 'horizon' | 'conflict' | 'gone' | 'not-yours' | 'guest' | 'read-only' | 'off' | 'limit';

export type ServerMsg =
  | {
      t: 'welcome';
      id: string;
      players: PlayerState[];
      office?: OfficeSnapshot;
      sprites?: SpriteIndex;
      ice?: IceEntry[];
      isAdmin?: boolean;
      /** Random token this connection sends as `X-Shyft-Session` when it calls the HTTP API. */
      session?: string;
      /** The published layout revision to fetch from `GET /api/layout`. */
      layoutRev?: number;
      /** The look of every claimed desk that has one, by desk id. */
      deskLooks?: Record<string, DeskLook>;
      /** The season, the server's local offset from UTC in minutes, and its clock in ms: for seasonal touches and time-of-day light. */
      season?: Season;
      tzOffsetMin?: number;
      now?: number;
      /** Whether this connection may edit the office layout. */
      canBuild?: boolean;
      /** The custom furniture and objects builders have added. */
      objects?: CustomObject[];
      /** The items members made in the studio (the ready-made ones ship with the app). */
      items?: ItemInfo[];
      /** The item helper's status, for builders. */
      helper?: 'off' | 'unavailable' | 'on';
      /** With `helper: 'unavailable'`: the service is set up but just failed, so it is worth trying again soon. */
      helperCooling?: boolean;
      /** Every pet, every placed plant, and this member's own unplaced plants. */
      companions?: { pets: PetView[]; plants: PlantView[] };
      /** The reservation board; absent when it is turned off (RESERVATION_APPS=off). */
      reservations?: ReservationsWelcome;
    }
  /**
   * The answer to `board`, the only message a board page gets besides the board's own: the office's clock in ms, the member
   * id this connection books as (null for a guest, who can look but not book) and the board (absent when it is turned off).
   */
  | { t: 'boardWelcome'; now: number; memberId: string | null; reservations?: ReservationsWelcome }
  /** Reservation board: a new booking, sent to everyone. */
  | { t: 'reservation'; booking: BookingView }
  /** Reservation board: these bookings were cancelled or have ended, sent to everyone. */
  | { t: 'reservationsGone'; ids: string[] }
  /** Reservation board: the answer to the sender's own `reserve` request `req`. */
  | { t: 'reserveResult'; req: number; ok: true; id: string }
  | { t: 'reserveResult'; req: number; ok: false; code: ReserveRefusal; conflict?: BookingView }
  /** The whole list again, with a new relay login of this page's own: for calls from now on, and for open ones when they reconnect. */
  | { t: 'ice'; ice: IceEntry[] }
  /** A pet was adopted or changed (name, color, following or resting, last care). */
  | { t: 'petUpsert'; pet: PetView }
  | { t: 'petGone'; owner: string }
  /** A plant was added or changed; to everyone when it is placed, else only to its owner. */
  | { t: 'plantUpsert'; plant: PlantView }
  /** A plant was removed, or is no longer placed in the office. */
  | { t: 'plantGone'; id: string }
  /** Someone looked after a pet or plant. `react: false` when it came too soon after the last one to play a second reaction. */
  | { t: 'care'; target: CareTarget; action: CareAction; by: string; at: number; react: boolean; wateredDays?: number; grew?: boolean }
  /** To a returning owner, once: who looked after their pet and plants while they were away (newest first). */
  | { t: 'careSummary'; entries: { by: string; action: CareAction; name: string; at: number }[] }
  /** Why a pet, plant or care message was refused; only to the sender. */
  | { t: 'companionError'; code: CompanionError; message: string }
  | { t: 'join'; player: PlayerState }
  | { t: 'leave'; id: string }
  | ({ t: 'state'; id: string } & Pose)
  /** Someone jumped; draw them rising and falling for a moment. */
  | { t: 'jump'; id: string }
  /** Someone got into a go-cart or put it away. To its own driver only when the server decided otherwise (a match, too many changes). */
  | { t: 'cart'; id: string; on: boolean }
  | { t: 'chat'; id: string; name: string; text: string; zone: string | null; scope?: ChatScope }
  | { t: 'links'; links: Link[]; conversation: ConversationInfo | null; full?: boolean }
  | { t: 'rtc'; from: string; data: unknown }
  /** Sent only to the sharer: the share started, or why it is not running. */
  | { t: 'shareState'; on: boolean; shareId?: string; reason?: 'full' | 'dnd' | 'left' | 'stopped' | 'arena' | 'status' }
  /** Someone's pen points on a share you can see. Relayed at once; the server keeps nothing. */
  | { t: 'ink'; from: string; shareId: string; strokeId: number; seq: number; pts: number[]; end?: true; keep?: true }
  | { t: 'inkClear'; from: string; shareId: string; scope: 'mine' | 'all' }
  /** To the sender only: too much ink too fast; the pen pauses for a moment. */
  | { t: 'inkSlow' }
  | {
      t: 'presence';
      id: string;
      status?: PlayerStatus;
      mic?: boolean;
      cam?: boolean;
      speaking?: boolean;
      avatar?: AvatarChoice;
    }
  | ({ t: 'office' } & OfficeSnapshot)
  /** Jam Room state, to the room's listeners only. `room: null` is sent once to someone who has just stopped being one. */
  | JamState
  | { t: 'jamNote'; text: string }
  /** Pointing Room messages, to people inside the room only (see PointingServerMsg). */
  | PointingServerMsg
  /** The look of every claimed desk that has one, by desk id: the full map, to everyone. */
  | { t: 'deskLooks'; looks: Record<string, DeskLook> }
  /** Why a `deskLook` was not saved; only to the sender. */
  | { t: 'deskLookError'; code: DeskLookError; message: string }
  /** The season changed (checked hourly). */
  | { t: 'season'; season: Season }
  | { t: 'correct'; x: number; y: number; reason: 'full' | 'restricted' | 'locked' | 'arena'; areaId?: string; deskId?: string }
  | { t: 'teleport'; x: number; y: number; reason: 'ring' | 'desk' | 'layout' | 'arena'; a?: number; back?: true }
  /** A new layout was published: fetch `GET /api/layout?rev=<rev>`. */
  | { t: 'layout'; rev: number; by: { name: string }; at: number }
  /** The custom objects changed (one was added or removed). */
  | { t: 'objects'; objects: CustomObject[] }
  /** A studio item was added, changed or removed: fetch the new or changed ones from `GET /api/items`. */
  | { t: 'items'; items: ItemInfo[] }
  /** The item helper was switched on or off, or stopped or started answering. Sent to everyone who can build. */
  | { t: 'helper'; status: 'off' | 'unavailable' | 'on'; cooling?: boolean }
  /** An admin turned building on or off; `canBuild` is this recipient's own permission. */
  | { t: 'building'; enabled: boolean; canBuild: boolean }
  | {
      t: 'notify';
      kind: NotifyKind;
      from?: string;
      areaId?: string;
      deskId?: string;
      /** For knocks: the knocker's stable id, which an occupant sends back in `admit`. */
      memberId?: string;
      ok?: boolean;
      /** For waves: this one answers a wave. */
      reply?: boolean;
      text?: string;
    }
  | {
      t: 'adminState';
      areaAllowed: Record<string, string[]>;
      buildingEnabled?: boolean;
      helperEnabled?: boolean;
      arenaEnabled?: boolean;
    }
  /** To everyone when it changes: the match's public summary (no money, health or gear). */
  | {
      t: 'arena';
      match: null | {
        phase: Phase;
        round: number;
        wins: Record<Team, number>;
        /** Milliseconds left in this phase. */
        endsIn: number;
        host: string;
        teams: Record<string, Team>;
        alive: string[];
        /** Who took the round that just ended (set from the round-end phase on). */
        lastWinner?: Team | 'draw';
      };
      /** The office's Arena switch (FR-025). Office-wide, sent to everyone; absent means unknown/keep the last value. */
      enabled?: boolean;
    }
  /** To everyone: a visual tracer. Non-players draw it silently. */
  | { t: 'arenaShot'; from: string; x0: number; y0: number; x1: number; y1: number; hit?: string }
  /** To one player only: their own state and the events that involve them. */
  | {
      t: 'arenaYou';
      health: number;
      armour: number;
      money: number;
      gear: string;
      event?: { kind: 'hit' | 'tagged' | 'tag' | 'bought' | 'refused'; by?: string; target?: string; seq?: number };
    }
  /** To match players only: the full scoreboard. */
  | { t: 'arenaBoard'; rows: { id: string; team: Team; tags: number; tagOuts: number; money: number }[] }
  | {
      t: 'sprites';
      sprites: SpriteIndex;
      /** Sent to the admin who reloaded: sheets that were skipped, and sheets that work but need a look. */
      rejected?: { file: string; errors: string[] }[];
      warnings?: { file: string; warning: string }[];
    };

export interface JamTrackInfo {
  id: string;
  provider: 'youtube';
  ref: string;
  title: string;
  byName: string;
}

export type JamState =
  | { t: 'jam'; room: null }
  | {
      t: 'jam';
      room: string;
      name: string;
      /** The server's clock, in ms. */
      now: number;
      mode: 'station' | 'track';
      station: { seed: number; epoch: number };
      track?: JamTrackInfo & { startedAt: number; len?: number };
      queue: (JamTrackInfo & { mine: boolean })[];
      /** Names, in join order. */
      listeners: string[];
    };

// ---------------------------------------------------------------------------------------------------------------------
// Pointing Room

export type PointingClientMsg = { t: 'pointing' } & PointingOp;

/**
 * The board of the Pointing Room the reader stands in. `room: null` is sent once to someone who has just left it.
 * `me` is the reader's own participant key, null until they are on the list (after a short stay inside); `seq` counts
 * the session's patches, so a gap is noticed and answered with a `sync`. `session` is null while the room has none.
 */
export type PointingState =
  | { t: 'pointing'; room: null }
  | { t: 'pointing'; room: string; roomName: string; me: Pid | null; seq: number; session: PointingView | null };

export type PointingServerMsg =
  | PointingState
  /** This room's ended sessions within their 12 h that the reader may open; per person. */
  | { t: 'pointingPast'; past: PastSummary[] }
  | { t: 'pointingPatch'; seq: number; patch: PointingPatch }
  /** A ticket's description, extra fields and comments, for the asker only. */
  | { t: 'pointingDetail'; task: string; description: string; extra: TaskExtra; comments: Comment[] }
  | { t: 'pointingComment'; task: string; comment: Comment }
  /**
   * An ended session's report; it carries its session id, so an open report is replaced only by its own. `mayEdit` is
   * set, per reader, only for its host or original host within 12 h (scale, column points, a new session with the rest).
   */
  | { t: 'pointingReport'; report: PointingReport; mayEdit?: true }
  | { t: 'pointingRefused'; code: RefusalCode; text: string }
  /** A plain-words line for everyone inside (host passed or back, the room stopped being a Pointing Room). */
  | { t: 'pointingNote'; text: string };
