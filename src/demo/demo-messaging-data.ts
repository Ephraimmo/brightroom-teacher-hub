/**
 * Demo mode's sample class announcements and messages (P7-05). Spread into
 * the seed by createDemoSeed().
 */
import type { AnnouncementAudience, ConversationKind } from "@/domain/messaging";

export interface DemoAnnouncement {
  id: string;
  institutionId: string;
  classId: string;
  authorUserId: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  createdAt: string;
  removedAt: string | null;
}

export interface DemoConversation {
  id: string;
  institutionId: string;
  learnerId: string;
  teacherMembershipId: string;
  otherUserId: string;
  kind: ConversationKind;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface DemoMessage {
  id: string;
  conversationId: string;
  senderUserId: string;
  body: string;
  createdAt: string;
  hiddenAt: string | null;
  hiddenReason: string | null;
}

export interface DemoMessageReport {
  id: string;
  messageId: string;
  reportedBy: string;
  reason: string;
  createdAt: string;
  status: "open" | "dismissed" | "removed";
  note: string | null;
}

const GREENRIDGE = "demo-school-greenridge";
const TEACHER = "demo-user-teacher";
const PARENT = "demo-user-parent";
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

export function demoMessaging(): {
  announcements: DemoAnnouncement[];
  conversations: DemoConversation[];
  messages: DemoMessage[];
  conversationReads: { conversationId: string; userId: string; lastReadAt: string }[];
  messageReports: DemoMessageReport[];
} {
  return {
    announcements: [
      {
        id: "demo-announcement-1",
        institutionId: GREENRIDGE,
        classId: "demo-class-9a",
        authorUserId: TEACHER,
        title: "Algebra test on Thursday",
        body: "The test covers chapters 4 to 6. Bring a calculator and a pencil.",
        audience: "both",
        createdAt: hoursAgo(30),
        removedAt: null,
      },
    ],
    conversations: [
      {
        id: "demo-conversation-1",
        institutionId: GREENRIDGE,
        learnerId: "demo-learner-1",
        teacherMembershipId: "demo-member-amina",
        otherUserId: PARENT,
        kind: "parent",
        createdAt: hoursAgo(50),
        lastMessageAt: hoursAgo(4),
      },
    ],
    messages: [
      {
        id: "demo-message-1",
        conversationId: "demo-conversation-1",
        senderUserId: PARENT,
        body: "Good morning Ms Dlamini. Ayanda struggled with last night's homework. Is there extra practice she can do?",
        createdAt: hoursAgo(50),
        hiddenAt: null,
        hiddenReason: null,
      },
      {
        id: "demo-message-2",
        conversationId: "demo-conversation-1",
        senderUserId: TEACHER,
        body: "Good morning Mrs Khumalo. Yes, I've added practice worksheets under Resources. She can bring questions to class on Wednesday.",
        createdAt: hoursAgo(4),
        hiddenAt: null,
        hiddenReason: null,
      },
    ],
    conversationReads: [
      { conversationId: "demo-conversation-1", userId: TEACHER, lastReadAt: hoursAgo(4) },
      { conversationId: "demo-conversation-1", userId: PARENT, lastReadAt: hoursAgo(50) },
    ],
    messageReports: [],
  };
}
