export interface S3Location {
  bucket: string;
  key: string;
}

export interface SpotifyTokens {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  connected_at: string;
  profile?: {
    id: string;
    display_name: string;
    email: string;
    country: string;
    followers: number;
    images: any[];
  };
}

export interface User {
  user_id: string;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  bio?: string;
  avatar_url?: S3Location;
  spotify?: SpotifyTokens;
  followers?: number;
  following?: number;
  favorite_artists: string[];
  favorite_projects: string[];
  created_at: string;
  updated_at?: string;
}

export interface MusicProject {
  project_id: string;
  title: string;
  title_lower: string;
  artist_id: string;
  type: "single" | "ep" | "album" | "mixtape";
  release_date: string;
  cover_image?: S3Location | string;
  tracks?: Track;
  genre?: string;
  description?: string;
  created_at: string;
  updated_at?: string;
}

export interface Artist {
  artist_id: string;
  name: string;
  image?: S3Location | string;
  genres: string[];
  description?: string;
  rating: number;
  created_at: string;
  updated_at?: string;
}

export interface Track {
  track_id: string;
  project_id: string;
  title: string;
  duration?: number;
  track_number: number;
}

export interface Review {
  review_id: string;
  project_id: string;
  user_id: string;
  content?: string;
  rating?: {
    rating_id: string;
    rating: number;
  };
  like_count?: number;
  comment_count?: number;
  created_at: string;
  updated_at?: string;
}

export interface Like {
  like_id: string;
  user_id: string;
  target_id: string; // review_id or comment_id
  target_type: "review" | "comment";
  created_at: string;
}

export interface Comment {
  comment_id: string;
  review_id: string;
  user_id: string;
  content: string;
  like_count: number;
  created_at: string;
  updated_at?: string;
}

export interface Rating {
  rating_id: string;
  target_id: string;
  rating_type: string;
  user_id: string;
  rating: number;
  created_at: string;
  updated_at?: string;
}

export interface Follow {
  follow_id: string;
  follower_id: string;
  following_id: string;
  created_at: string;
}

export interface DiaryEntry {
  entry_id: string;
  user_id: string;
  project_id: string;
  entry_date: string;
  rating?: { rating_id: string; rating: number };
  created_at: string;
  updated_at?: string;
}

export interface Share {
  share_id: string;
  from_user_id: string;
  to_user_id: string;
  project_id: string;
  message?: string;
  read_at?: string;
  created_at: string;
}

export interface SignUpInput {
  username: string;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  bio?: string;
  avatar_url?: S3Location;
}

export interface SignInInput {
  username: string;
  password: string;
}

export type TrendingProject = {
  trending_score: number;
  rank: number;
  last_computed: string;
  review_count: number;
  avg_rating: number;
};

export interface Notification {
  notification_id: string; // UUID
  user_id: string; // UUID (customer or therapist)
  notification_type: string; // e.g. "match_request", "message", "reminder", "system"
  title: string;
  action_url?: string | null;
  expo_action_uri?: string | null;
  message: string;
  is_read: boolean;
  created_at: string;
  updated_at: string;
}
