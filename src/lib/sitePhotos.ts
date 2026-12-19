// Site photos: shared types and the one account that may upload them.
/** Only the site account uploads site photos (decided 19-12-2026). Everyone who can open the project sees them. */
export const PHOTO_UPLOADER_EMAIL = 'user@swelectes.com';
export const canUploadPhotos = (u: { email?: string | null } | null | undefined) => !!u?.email && u.email.trim().toLowerCase() === PHOTO_UPLOADER_EMAIL;

export interface SitePhoto {
  id: string;
  projectId: string;
  fileName: string | null;
  caption: string | null;
  section: string | null;
  source: 'camera' | 'gallery';
  takenAt: string | null;
  uploadedAt: string;
  uploadedByEmail: string | null;
  uploadedById: string | null;
  sizeBytes: number | null;
  width: number | null;
  height: number | null;
  /** short-lived link to the photo */
  url: string;
  thumbUrl: string;
}
