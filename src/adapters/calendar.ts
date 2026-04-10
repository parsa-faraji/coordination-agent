/**
 * Google Calendar Channel Adapter
 *
 * Shares OAuth with Gmail adapter. Fetches upcoming events and
 * converts them into tasks (meeting prep, RSVP needed, etc.).
 *
 * Setup: Same as Gmail — uses the same Google OAuth credentials.
 * Just enable the Google Calendar API in your Google Cloud project.
 */

import { google, calendar_v3 } from "googleapis";
import { v4 as uuid } from "uuid";
import { getOAuth2Client } from "./gmail";
import type {
  ChannelAdapter,
  CanonicalMessage,
  OutboundMessage,
  DeliveryReceipt,
  HealthStatus,
} from "./types";

let calendarClient: calendar_v3.Calendar | null = null;

function getCalendarClient(): calendar_v3.Calendar {
  if (!calendarClient) {
    const auth = getOAuth2Client();
    if (process.env.GOOGLE_REFRESH_TOKEN) {
      auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
    }
    calendarClient = google.calendar({ version: "v3", auth });
  }
  return calendarClient;
}

function eventToMessage(event: calendar_v3.Schema$Event): CanonicalMessage {
  const organizer = event.organizer || {};
  const attendees = (event.attendees || []).map((a) => ({
    name: a.displayName || undefined,
    email: a.email || undefined,
    channel: "calendar" as const,
    channelIdentifier: a.email || "unknown",
  }));

  const start = event.start?.dateTime || event.start?.date || "";
  const end = event.end?.dateTime || event.end?.date || "";

  const bodyParts = [];
  if (event.description) bodyParts.push(event.description);
  if (event.location) bodyParts.push(`Location: ${event.location}`);
  if (event.hangoutLink) bodyParts.push(`Meet: ${event.hangoutLink}`);
  if (attendees.length > 0) {
    bodyParts.push(`Attendees: ${attendees.map((a) => a.name || a.email).join(", ")}`);
  }
  bodyParts.push(`Time: ${start} - ${end}`);

  // Detect if the user needs to respond
  const userAttendee = (event.attendees || []).find(
    (a) => a.self === true
  );
  const needsRSVP = userAttendee?.responseStatus === "needsAction";

  if (needsRSVP) {
    bodyParts.push("\n[RSVP NEEDED - You haven't responded to this event yet]");
  }

  return {
    id: uuid(),
    sourceChannel: "calendar",
    sourceMessageId: event.id || uuid(),
    sourceThreadId: event.recurringEventId || undefined,
    timestamp: start ? new Date(start).toISOString() : new Date().toISOString(),
    ingestedAt: new Date().toISOString(),
    sender: {
      name: organizer.displayName || organizer.email || "Calendar",
      email: organizer.email || undefined,
      channel: "calendar",
      channelIdentifier: organizer.email || "calendar",
    },
    recipients: attendees,
    subject: event.summary || "Untitled Event",
    body: bodyParts.join("\n"),
    snippet: `${event.summary || "Event"} - ${start}`,
    isReply: false,
    rawPayload: {
      eventId: event.id,
      calendarId: "primary",
      status: event.status,
      needsRSVP,
      htmlLink: event.htmlLink,
    },
  };
}

export const calendarAdapter: ChannelAdapter = {
  channelId: "calendar",

  async connect() {
    getCalendarClient();
  },

  async disconnect() {
    calendarClient = null;
  },

  async fetchMessages(options?: { maxResults?: number; since?: string }): Promise<CanonicalMessage[]> {
    const calendar = getCalendarClient();
    const maxResults = options?.maxResults || 20;

    const timeMin = options?.since
      ? new Date(options.since).toISOString()
      : new Date().toISOString();

    // Fetch events for the next 7 days
    const timeMax = new Date();
    timeMax.setDate(timeMax.getDate() + 7);

    const response = await calendar.events.list({
      calendarId: "primary",
      timeMin,
      timeMax: timeMax.toISOString(),
      maxResults,
      singleEvents: true,
      orderBy: "startTime",
    });

    if (!response.data.items) return [];

    return response.data.items.map(eventToMessage);
  },

  async sendResponse(response: OutboundMessage): Promise<DeliveryReceipt> {
    // Calendar "responses" are RSVP updates
    const calendar = getCalendarClient();
    const eventId = response.threadId;

    if (!eventId) {
      return { success: false, error: "No event ID" };
    }

    try {
      // Update RSVP status
      const event = await calendar.events.get({
        calendarId: "primary",
        eventId,
      });

      if (!event.data.attendees) {
        return { success: false, error: "No attendees on event" };
      }

      // Find self and update response
      const updatedAttendees = event.data.attendees.map((a) => {
        if (a.self) {
          return {
            ...a,
            responseStatus: response.body.toLowerCase().includes("accept")
              ? "accepted"
              : response.body.toLowerCase().includes("decline")
                ? "declined"
                : "tentative",
          };
        }
        return a;
      });

      await calendar.events.patch({
        calendarId: "primary",
        eventId,
        requestBody: {
          attendees: updatedAttendees,
        },
      });

      return { success: true, messageId: eventId };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "RSVP failed" };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    try {
      const calendar = getCalendarClient();
      await calendar.calendarList.list({ maxResults: 1 });
      return { connected: true, lastSync: new Date().toISOString() };
    } catch (err) {
      return {
        connected: false,
        error: err instanceof Error ? err.message : "Not connected",
      };
    }
  },
};
