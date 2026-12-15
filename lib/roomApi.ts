import { getStoredLocale, localize } from "@/lib/i18n";
import type { RoomModulesAdmission } from "@/lib/roomModules";

export interface RoomRecord {
  code: string;
  createdAt: string;
  expiresAt: string;
  passwordRequired: boolean;
  passwordManagedByNin?: boolean;
}

interface RoomResponse {
  room: RoomRecord;
}

interface CreateRoomResponse extends RoomResponse {
  joinPath: string;
  ownerToken?: string;
}

interface RoomAdmissionResponse extends RoomResponse {
  admitted: true;
  backgroundToken?: string | null;
  jitsiToken: string | null;
  eventsToken?: string | null;
  widgetToken?: string | null;
  modules?: RoomModulesAdmission;
  audioTelemetry?: boolean;
  chatMemory?: boolean;
}

export class RoomApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "RoomApiError";
    this.status = status;
  }
}

async function roomRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  const locale = getStoredLocale();

  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        "X-Ninjitsi-Locale": locale,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch {
    throw new RoomApiError(
      localize(
        locale,
        "The room server is unavailable. Make sure Ninjitsi is running.",
        "Сервер комнат недоступен. Проверьте, что Ninjitsi запущен.",
      ),
      0,
    );
  }

  const body = (await response.json().catch(() => null)) as
    | { error?: string }
    | T
    | null;

  if (!response.ok) {
    const responseError =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : null;

    throw new RoomApiError(
      responseError ??
        localize(
          locale,
          "The room server rejected the request.",
          "Сервер комнат отклонил запрос.",
        ),
      response.status,
    );
  }

  return body as T;
}

export async function createRoom(password: string): Promise<CreateRoomResponse> {
  return roomRequest<CreateRoomResponse>("/api/rooms", {
    body: JSON.stringify({ password }),
    method: "POST",
  });
}

export async function getRoom(code: string): Promise<RoomRecord> {
  const response = await roomRequest<RoomResponse>(
    `/api/rooms/${encodeURIComponent(code)}`,
  );

  return response.room;
}

export async function changeRoomPassword(code: string, ownerToken: string, password: string) {
  const response = await roomRequest<RoomResponse>(
    `/api/rooms/${encodeURIComponent(code)}/password`,
    { method:"PATCH", body:JSON.stringify({ password }), headers:{ Authorization:`Bearer ${ownerToken}` } },
  );
  return response.room;
}

export async function authorizeRoom(
  code: string,
  password: string,
  displayName: string,
  signal?: AbortSignal,
): Promise<RoomAdmissionResponse> {
  return roomRequest<RoomAdmissionResponse>(
    `/api/rooms/${encodeURIComponent(code)}/join`,
    {
      body: JSON.stringify({ displayName, password }),
      method: "POST",
      signal,
    },
  );
}
