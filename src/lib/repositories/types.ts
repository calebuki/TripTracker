import type {
  CreateMomentCommentInput,
  CreateMomentInput,
  CreateTripInput,
  Moment,
  MomentComment,
  Trip,
  TripRecord,
  CrumbsUser,
  WatchedTrip,
  UpdateMomentInput,
  UpdateTripSettingsInput,
} from "@/types/crumbs";

export interface TripRepository {
  mode: "demo" | "supabase";
  getSessionUser(): Promise<CrumbsUser | null>;
  signInWithPassword(
    email: string,
    password: string,
    rememberMe: boolean,
  ): Promise<void>;
  signOut(): Promise<void>;
  updateCurrentUserDisplayName(displayName: string): Promise<CrumbsUser>;
  createTrip(input: CreateTripInput): Promise<Trip>;
  getActiveTripForCurrentUser(): Promise<Trip | null>;
  getLatestOwnedTripForCurrentUser(): Promise<Trip | null>;
  listTripsForCurrentUser(): Promise<Trip[]>;
  listWatchedTripsForCurrentUser(): Promise<WatchedTrip[]>;
  watchTrip(tripId: string): Promise<void>;
  unwatchTrip(tripId: string): Promise<void>;
  getTripUniqueViewerCount(tripId: string): Promise<number>;
  recordTripView(tripId: string): Promise<number>;
  getTripById(tripId: string): Promise<TripRecord | null>;
  getTripByShareSlug(shareSlug: string): Promise<TripRecord | null>;
  getTripByShareCode(shareCode: string): Promise<TripRecord | null>;
  getShareSlugByCode(shareCode: string): Promise<string | null>;
  unlockSharedTrip(shareSlug: string, passcode: string): Promise<boolean>;
  listMomentComments(momentId: string): Promise<MomentComment[]>;
  createMomentComment(input: CreateMomentCommentInput): Promise<MomentComment>;
  createMoment(input: CreateMomentInput): Promise<Moment>;
  updateMoment(momentId: string, input: UpdateMomentInput): Promise<Moment>;
  updateMomentVisibility(
    momentId: string,
    visibility: Moment["visibility"],
  ): Promise<void>;
  deleteMoment(momentId: string): Promise<void>;
  updateTripSettings(
    tripId: string,
    input: UpdateTripSettingsInput,
  ): Promise<Trip>;
}
