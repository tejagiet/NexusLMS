import { instance } from '@viz-js/viz';
import { mkdir, writeFile } from 'node:fs/promises';

const diagrams = {
  "01-system-architecture": [
    "System architecture",
    [
      "Portal browser",
      "NestJS REST API",
      "Prisma client",
      "PostgreSQL",
      "Private Backblaze B2",
      "Local media adapter"
    ],
    [
      [
        0,
        1,
        "HTTPS"
      ],
      [
        1,
        2,
        "typed queries"
      ],
      [
        2,
        3,
        "SQL"
      ],
      [
        1,
        4,
        "sign and verify"
      ],
      [
        0,
        4,
        "direct PUT / GET"
      ],
      [
        1,
        5,
        "signed Range"
      ],
      [
        0,
        5,
        "local GET"
      ]
    ]
  ],
  "02-entity-relationship": [
    "Entity relationships",
    [
      "Institution & Department",
      "Branch & AcademicSection",
      "AcademicYear & Semester",
      "User (Student / Staff)",
      "StudentSectionAssignment",
      "ClassTeacherAssignment",
      "Subject & SectionSubject",
      "SubjectFacultyAssignment",
      "Course & Lesson",
      "PhysicalNoteSubmission",
      "EvaluationScheme & Record",
      "StudentAcademicResult",
      "StudentRankSnapshot",
      "ResultCorrection"
    ],
    [
      [0, 1, "hierarchy"],
      [2, 1, "year / sem"],
      [3, 4, "placed in"],
      [1, 4, "section roster"],
      [1, 5, "primary teacher"],
      [1, 6, "mapped subjects"],
      [6, 7, "theory / practical"],
      [6, 8, "course targets"],
      [8, 9, "daily requirements"],
      [9, 10, "rubrics & categories"],
      [10, 11, "weighted calculation"],
      [11, 12, "competition RANK()"],
      [11, 13, "approved revisions"]
    ]
  ],
  "03-use-cases": [
    "Portal use cases",
    [
      "Student",
      "Lecturer",
      "Lab Technician",
      "HOD",
      "Vice Principal / Principal",
      "Administrator",
      "Study videos & activities",
      "Hand in physical notebook",
      "Create and assign",
      "Verify physical notes",
      "Record practical",
      "Approve publication",
      "Scope monitoring",
      "Manage accounts"
    ],
    [
      [0, 6],
      [0, 7],
      [1, 8],
      [1, 9],
      [2, 10],
      [3, 11],
      [3, 12],
      [4, 12],
      [5, 13]
    ]
  ],
  "04-class-model": [
    "API class relationships",
    [
      "AuthController",
      "AuthGuard",
      "CoursesController",
      "LearningController",
      "MediaController",
      "OperationsController",
      "AcademicStructureController",
      "SectionsController",
      "EvaluationController",
      "AcademicScopeService",
      "Storage",
      "Db extends PrismaClient"
    ],
    [
      [0, 11],
      [1, 11],
      [2, 1],
      [2, 11],
      [3, 1],
      [3, 11],
      [4, 1],
      [4, 10],
      [4, 11],
      [5, 11],
      [6, 1],
      [6, 9],
      [6, 11],
      [7, 1],
      [7, 9],
      [7, 11],
      [8, 1],
      [8, 9],
      [8, 11],
      [9, 11]
    ]
  ],
  "05-activity": [
    "Student activity",
    [
      "Sign in",
      "Open daily requirement",
      "Watch required videos",
      "Complete daily activity",
      "Prepare physical notebook",
      "Submit notebook to faculty",
      "Faculty updates status",
      "Correct & resubmit physical notebook",
      "Faculty verified"
    ],
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7, "corrections required"],
      [7, 6, "resubmitted physically"],
      [6, 8, "received + learning complete"]
    ]
  ],
  "06-review-sequence": [
    "Physical notes verification sequence",
    [
      "1 Student completes videos & activity",
      "2 Student submits physical notebook",
      "3 Faculty opens Verification Portal",
      "4 Guard & API check faculty scope",
      "5 Faculty marks Received / Under Verification",
      "6 API verifies video + activity completion",
      "7 API writes submission, verification & history"
    ],
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6]
    ]
  ],
  "07-data-flow-context": [
    "Data flow level 0",
    [
      "Students",
      "Academic staff",
      "Administrators",
      "NEXUS LMS",
      "Media storage"
    ],
    [
      [
        0,
        3,
        "video progress and activity completion"
      ],
      [
        3,
        0,
        "lessons, status and remarks"
      ],
      [
        1,
        3,
        "courses and physical verification"
      ],
      [
        3,
        1,
        "reports and summaries"
      ],
      [
        2,
        3,
        "account controls"
      ],
      [
        3,
        4,
        "media authorization"
      ],
      [
        4,
        0,
        "file bytes"
      ]
    ]
  ],
  "08-data-flow-level-1": [
    "Data flow level 1",
    [
      "Browser",
      "1 Auth",
      "2 Courses",
      "3 Daily learning",
      "4 Media",
      "5 Reports",
      "D1 Sessions",
      "D2 Academic records",
      "D3 Media objects"
    ],
    [
      [
        0,
        1
      ],
      [
        0,
        2
      ],
      [
        0,
        3
      ],
      [
        0,
        4
      ],
      [
        0,
        5
      ],
      [
        1,
        6
      ],
      [
        2,
        7
      ],
      [
        3,
        7
      ],
      [
        4,
        7
      ],
      [
        4,
        8
      ],
      [
        7,
        5
      ]
    ]
  ],
  "09-authentication": [
    "Authentication",
    [
      "Identifier and password",
      "Find active account",
      "Verify Argon2id",
      "Write session and digest",
      "Issue access token",
      "Rotate refresh cookie",
      "Revoke on sign-out"
    ],
    [
      [
        0,
        1
      ],
      [
        1,
        2
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        4,
        6
      ],
      [
        5,
        6
      ]
    ]
  ],
  "10-course-enrollment": [
    "Course enrollment",
    [
      "Published course",
      "Eligible student",
      "Elective / additional",
      "Mandatory",
      "Student enrolls",
      "Scoped staff enrolls",
      "Unique enrollment"
    ],
    [
      [
        0,
        1
      ],
      [
        1,
        2
      ],
      [
        1,
        3
      ],
      [
        2,
        4
      ],
      [
        3,
        5
      ],
      [
        4,
        6
      ],
      [
        5,
        6
      ]
    ]
  ],
  "11-course-publication": [
    "Course publication",
    [
      "Draft course",
      "Add course lesson",
      "Pending review",
      "Scoped authority",
      "Approved",
      "Published",
      "Enrollment and daily assignment"
    ],
    [
      [
        0,
        1
      ],
      [
        1,
        2
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        5,
        6
      ]
    ]
  ],
  "12-video-upload": [
    "Video upload",
    [
      "Instructor selects MP4",
      "Validate course and lesson",
      "Reserve quota",
      "Presign PUT",
      "Browser uploads bytes",
      "Verify object size",
      "Attach ready media"
    ],
    [
      [
        0,
        1
      ],
      [
        1,
        2
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        5,
        6
      ]
    ]
  ],
  "13-video-streaming": [
    "Video streaming",
    [
      "Open enrolled course",
      "API checks enrollment",
      "Signed playback URL",
      "Storage responds to Range",
      "HTML5 player",
      "Save watched intervals",
      "Resume saved position"
    ],
    [
      [
        0,
        1
      ],
      [
        1,
        2
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        5,
        6
      ]
    ]
  ],
  "14-daily-learning": [
    "Mandatory daily learning",
    [
      "Faculty assigns unit, topic & activities",
      "Set date and deadline",
      "Student watches videos & completes activity",
      "Student writes physical notebook",
      "Student hands notebook to faculty",
      "Faculty marks Received & checks completion",
      "Faculty verifies physical notes"
    ],
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6]
    ]
  ],
  "15-notes-review": [
    "Physical notes verification states",
    [
      "Learning Pending",
      "Physical Notes Pending",
      "Physical Notes Received",
      "Under Verification",
      "Corrections / Resubmission Required",
      "Faculty Verified",
      "Exempted"
    ],
    [
      [0, 1, "videos + activities done"],
      [1, 2, "faculty marks received"],
      [2, 3, "review started"],
      [3, 4, "remarks logged"],
      [4, 2, "notebook returned"],
      [3, 5, "approved + complete"],
      [2, 5, "approved + complete"],
      [1, 6, "authority exempts"]
    ]
  ],
  "16-authority-monitoring": [
    "Higher authority monitoring",
    [
      "Lecturer",
      "HOD",
      "Vice Principal / Principal",
      "Owned courses",
      "Department",
      "Institution",
      "Physical verification & dept metrics",
      "Daily CSV & notices"
    ],
    [
      [0, 3],
      [1, 4],
      [2, 5],
      [3, 6],
      [4, 6],
      [5, 6],
      [6, 7]
    ]
  ],
  "17-laboratory": [
    "Practical verification",
    [
      "Course scope",
      "Student enrollment",
      "Technician records activity",
      "Store observations",
      "Scoped verifier",
      "Verified record",
      "Student views own record"
    ],
    [
      [
        0,
        2
      ],
      [
        1,
        2
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        5,
        6
      ]
    ]
  ],
  "18-future-nexus": [
    "Proposed NEXUS integration",
    [
      "College identity service",
      "Academic directory",
      "Institutional notifications",
      "Identity adapter",
      "Academic data adapter",
      "Notification adapter",
      "LMS portal and API",
      "Independent LMS database"
    ],
    [
      [
        0,
        3
      ],
      [
        1,
        4
      ],
      [
        2,
        5
      ],
      [
        3,
        6
      ],
      [
        4,
        6
      ],
      [
        6,
        5
      ],
      [
        6,
        7
      ]
    ]
  ],
  "19-future-windows-media": [
    "Proposed Windows media hosting",
    [
      "Enrolled browser",
      "LMS API",
      "Public HTTPS tunnel",
      "Windows media service",
      "Local storage volume",
      "Backups",
      "Private Backblaze originals"
    ],
    [
      [
        0,
        1,
        "authorize"
      ],
      [
        1,
        0,
        "signed URL"
      ],
      [
        0,
        2,
        "HTTPS Range"
      ],
      [
        2,
        3
      ],
      [
        3,
        4
      ],
      [
        4,
        5
      ],
      [
        6,
        4,
        "verified batch copy"
      ]
    ]
  ],
  "20-academic-hierarchy": [
    "GIET Polytechnic academic hierarchy",
    [
      "GIET Polytechnic College",
      "Department",
      "Branch / Sub-branch",
      "Academic Year & Semester",
      "Academic Section",
      "Class Teacher & Subject Faculty",
      "Section Subjects & Courses",
      "Registered Students (PIN)"
    ],
    [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [4, 6],
      [4, 7]
    ]
  ],
  "21-evaluation-marks-engine": [
    "Evaluation, weighted marks & result engine",
    [
      "Physical Notes (20%)",
      "Assignments (20%)",
      "Practicals (20%)",
      "Internal Exam (40%)",
      "Weighted Scheme Engine",
      "Result Completeness Guard",
      "Published Academic Result",
      "Approved Result Correction"
    ],
    [
      [0, 4],
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 5, "missing -> INCOMPLETE"],
      [5, 6, "publish + snapshot"],
      [6, 7, "HOD/Principal approves"]
    ]
  ],
  "22-ranking-architecture": [
    "Multi-scope competition ranking & privacy",
    [
      "Published Section Results",
      "Comparable Scheme Check",
      "PostgreSQL RANK() Engine",
      "Section / Class / Branch / Dept Ranks",
      "PENDING_RESULT Guard",
      "Student Official Portal",
      "Privacy Alias Opt-In Leaderboard"
    ],
    [
      [0, 1],
      [1, 2, "tie-aware"],
      [2, 3],
      [1, 4, "if incomplete"],
      [3, 5],
      [3, 6, "optional alias"]
    ]
  ]
};
const output = 'docs/diagrams';
await mkdir(output, { recursive: true });
const viz = await instance();
const quote = value => JSON.stringify(value);
for (const [name, [title, nodes, edges]] of Object.entries(diagrams)) {
  const lines = [
    'digraph G {',
    'graph [bgcolor="#f4faf8", pad="0.28", rankdir=' + (nodes.length > 10 ? 'TB' : 'LR') + ', nodesep="0.3", ranksep="0.4", label=' + quote(title) + ', labelloc=t, fontsize=21, fontname="Arial Bold", fontcolor="#17423e"];',
    'node [shape=box, style="rounded,filled", fillcolor="#e0f1eb", color="#9ebfb5", fontcolor="#183d39", fontname="Arial", fontsize=13, margin="0.18,0.11"];',
    'edge [color="#428675", fontcolor="#315955", fontname="Arial", fontsize=10];',
    ...nodes.map((node, index) => 'n' + index + ' [label=' + quote(node) + '];'),
    ...edges.map(([from, to, label]) => 'n' + from + ' -> n' + to + (label ? ' [label=' + quote(label) + ']' : '') + ';'),
    '}'
  ];
  const dot = lines.join('\n');
  await writeFile(output + '/' + name + '.dot', dot, 'utf8');
  await writeFile(output + '/' + name + '.svg', viz.renderString(dot, { format: 'svg' }), 'utf8');
}
console.log('Exported ' + Object.keys(diagrams).length + ' Graphviz diagrams.');
