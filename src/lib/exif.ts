import exifr from "exifr";

export interface ExtractedPhotoMetadata {
  latitude: number | null;
  longitude: number | null;
  takenAt: string | null;
  metadataError: string | null;
}

export async function extractPhotoMetadata(
  file: File,
): Promise<ExtractedPhotoMetadata> {
  if (file.type.startsWith("video/")) {
    return {
      latitude: null,
      longitude: null,
      takenAt: null,
      metadataError: null,
    };
  }

  try {
    const [gps, details] = await Promise.all([
      exifr.gps(file).catch(() => null),
      exifr.parse(file, ["DateTimeOriginal"]).catch(() => null),
    ]);

    const rawTakenAt = details?.DateTimeOriginal;
    const takenAt =
      rawTakenAt instanceof Date ? rawTakenAt.toISOString() : null;

    return {
      latitude: gps?.latitude ?? null,
      longitude: gps?.longitude ?? null,
      takenAt,
      metadataError: null,
    };
  } catch {
    return {
      latitude: null,
      longitude: null,
      takenAt: null,
      metadataError:
        "Crumbs could not read location metadata from this photo.",
    };
  }
}

const strippableRasterTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * Re-encodes JPEG/PNG/WebP uploads through a canvas before uploading so
 * raw EXIF GPS coordinates, camera serials, and device metadata are stripped
 * from the stored file.
 */
export async function stripPhotoMetadata(file: File): Promise<File> {
  if (
    typeof document === "undefined" ||
    !strippableRasterTypes.has(file.type.toLowerCase())
  ) {
    return file;
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Could not decode image."));
        img.src = objectUrl;
      });

      const width = image.naturalWidth;
      const height = image.naturalHeight;
      if (!width || !height) {
        return file;
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        return file;
      }

      context.drawImage(image, 0, 0, width, height);
      const outputType = file.type.toLowerCase();
      const quality = outputType === "image/png" ? undefined : 0.92;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, outputType, quality),
      );

      if (!blob || blob.size === 0) {
        return file;
      }

      return new File([blob], file.name, {
        type: outputType,
        lastModified: Date.now(),
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return file;
  }
}
