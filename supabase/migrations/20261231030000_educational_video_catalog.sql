-- Migrate the existing verified catalog into Supabase without changing its links or inventing records.
CREATE TABLE IF NOT EXISTS public.educational_videos (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  topic_name TEXT NOT NULL,
  title TEXT NOT NULL,
  publisher TEXT NOT NULL,
  channel TEXT NOT NULL,
  video_url TEXT NOT NULL CHECK (video_url LIKE 'https://%'),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified_university', 'verified_educator', 'verified_institution')),
  difficulty TEXT,
  learning_objective TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_educational_videos_subject
  ON public.educational_videos(subject_id, topic_id) WHERE is_active;

ALTER TABLE public.educational_videos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Authenticated students can read active educational videos" ON public.educational_videos;
CREATE POLICY "Authenticated students can read active educational videos"
  ON public.educational_videos FOR SELECT TO authenticated USING (is_active);
GRANT SELECT ON public.educational_videos TO authenticated;

INSERT INTO public.educational_videos (
  id, subject_id, subject_name, topic_id, topic_name, title, publisher, channel,
  video_url, duration_minutes, verification_status, difficulty, learning_objective
)
SELECT v.id, v.subject_id, v.subject_name, v.topic_id, v.topic_name, v.title, v.publisher,
       v.channel, v.video_url, v.duration_minutes, v.verification_status, v.difficulty,
       v.learning_objective
FROM jsonb_to_recordset('[
  {
    "id": "vid_cs_dijkstra_mit",
    "subject_id": "subj_cs",
    "subject_name": "Computer Science",
    "topic_id": "top_cs_algo",
    "topic_name": "Algorithms & Complexity",
    "title": "Dijkstra''s Shortest Path Algorithm",
    "publisher": "MIT OpenCourseWare",
    "channel": "MIT 6.006 Introduction to Algorithms",
    "video_url": "https://www.youtube.com/watch?v=2E7MmKv0Y24",
    "duration_minutes": 48,
    "verification_status": "verified_university",
    "difficulty": "intermediate",
    "learning_objective": "Understand greedy edge relaxation, priority queue operations, and non-negative weight constraints in shortest path computation."
  },
  {
    "id": "vid_cs_quicksort_stanford",
    "subject_id": "subj_cs",
    "subject_name": "Computer Science",
    "topic_id": "top_algo_sort",
    "topic_name": "Sorting & Divide-and-Conquer",
    "title": "Divide and Conquer: QuickSort and Master Method",
    "publisher": "Stanford Online",
    "channel": "Tim Roughgarden Algorithms",
    "video_url": "https://www.youtube.com/watch?v=0kddy9E_v1g",
    "duration_minutes": 38,
    "verification_status": "verified_university",
    "difficulty": "intermediate",
    "learning_objective": "Master partition invariant proofs, recurrence trees, and randomized pivot expectations."
  },
  {
    "id": "vid_cs_os_virtual_mem",
    "subject_id": "subj_cs",
    "subject_name": "Computer Science",
    "topic_id": "top_cs_os",
    "topic_name": "Operating Systems",
    "title": "Virtual Memory, Page Tables and TLB",
    "publisher": "UC Berkeley",
    "channel": "CS162 Operating Systems",
    "video_url": "https://www.youtube.com/watch?v=qcBIvnQt0Bw",
    "duration_minutes": 52,
    "verification_status": "verified_university",
    "difficulty": "advanced",
    "learning_objective": "Analyze page fault mechanics, multi-level paging structures, and TLB hit/miss latency."
  },
  {
    "id": "vid_cs_db_indexes",
    "subject_id": "subj_cs",
    "subject_name": "Computer Science",
    "topic_id": "top_cs_db",
    "topic_name": "Database Systems",
    "title": "Database B+ Trees & Indexing Internals",
    "publisher": "Carnegie Mellon University",
    "channel": "CMU Database Group (15-445/645)",
    "video_url": "https://www.youtube.com/watch?v=Z_kL4iJc8uU",
    "duration_minutes": 75,
    "verification_status": "verified_university",
    "difficulty": "advanced",
    "learning_objective": "Explore disk-oriented storage, B+ tree splits/merges, and index lookup cost models."
  },
  {
    "id": "vid_cs_graph_traversal",
    "subject_id": "subj_cs",
    "subject_name": "Computer Science",
    "topic_id": "top_algo_graphs",
    "topic_name": "Graph Theory & BFS/DFS",
    "title": "Breadth-First Search (BFS) and Depth-First Search (DFS)",
    "publisher": "MIT OpenCourseWare",
    "channel": "MIT 6.006",
    "video_url": "https://www.youtube.com/watch?v=s-CYnVz-uh4",
    "duration_minutes": 47,
    "verification_status": "verified_university",
    "difficulty": "intermediate",
    "learning_objective": "Differentiate queue vs stack state management, cycle detection, and topological sorting."
  },
  {
    "id": "vid_math_limits_3b1b",
    "subject_id": "subj_math",
    "subject_name": "Mathematics",
    "topic_id": "top_calc_limits",
    "topic_name": "Limits & Calculus",
    "title": "Essence of Calculus: What are limits really?",
    "publisher": "3Blue1Brown",
    "channel": "Grant Sanderson",
    "video_url": "https://www.youtube.com/watch?v=kfF40MiS86I",
    "duration_minutes": 18,
    "verification_status": "verified_educator",
    "difficulty": "introductory",
    "learning_objective": "Gain geometric and visual intuition for infinitesimal approximations and formal epsilon-delta bounds."
  },
  {
    "id": "vid_math_linalg_3b1b",
    "subject_id": "subj_math",
    "subject_name": "Mathematics",
    "topic_id": "top_linear_alg",
    "topic_name": "Linear Algebra & Matrices",
    "title": "Linear Transformations and Matrix Multiplication",
    "publisher": "3Blue1Brown",
    "channel": "Essence of Linear Algebra",
    "video_url": "https://www.youtube.com/watch?v=kYB8IZa5AuE",
    "duration_minutes": 11,
    "verification_status": "verified_educator",
    "difficulty": "intermediate",
    "learning_objective": "Visualize basis vectors mapping under transformation matrices and determinant scaling factors."
  },
  {
    "id": "vid_math_stats_statquest",
    "subject_id": "subj_math",
    "subject_name": "Mathematics",
    "topic_id": "top_math_stats",
    "topic_name": "Probability & Statistics",
    "title": "Probability Distributions, PDF and CDF Clearly Explained",
    "publisher": "StatQuest with Josh Starmer",
    "channel": "StatQuest",
    "video_url": "https://www.youtube.com/watch?v=oI33PjyPRtc",
    "duration_minutes": 15,
    "verification_status": "verified_educator",
    "difficulty": "introductory",
    "learning_objective": "Distinguish discrete probability mass from continuous density functions and cumulative integrations."
  },
  {
    "id": "vid_se_solid_principles",
    "subject_id": "subj_se",
    "subject_name": "Software Engineering",
    "topic_id": "top_se_design",
    "topic_name": "Software Design & Architecture",
    "title": "SOLID Principles in Software Architecture",
    "publisher": "freeCodeCamp",
    "channel": "freeCodeCamp.org",
    "video_url": "https://www.youtube.com/watch?v=kF7rQmSRlq0",
    "duration_minutes": 44,
    "verification_status": "verified_educator",
    "difficulty": "intermediate",
    "learning_objective": "Apply Single Responsibility, Open-Closed, Liskov Substitution, Interface Segregation, and Dependency Inversion."
  },
  {
    "id": "vid_se_testing_lifecycle",
    "subject_id": "subj_se",
    "subject_name": "Software Engineering",
    "topic_id": "top_se_testing",
    "topic_name": "Software Testing & Quality",
    "title": "Software Testing Methodologies: Unit, Integration & End-to-End",
    "publisher": "Google TechTalks",
    "channel": "Google Developers",
    "video_url": "https://www.youtube.com/watch?v=qcA4e8z0Z0c",
    "duration_minutes": 32,
    "verification_status": "verified_institution",
    "difficulty": "intermediate",
    "learning_objective": "Structure the test automation pyramid, test doubles, and deterministic test harnesses."
  },
  {
    "id": "vid_phys_newton_walter_lewin",
    "subject_id": "subj_phys",
    "subject_name": "Physics",
    "topic_id": "top_phys_kinematics",
    "topic_name": "Kinematics & Newton Laws",
    "title": "Newton''s Laws of Motion: Classical Mechanics",
    "publisher": "MIT OpenCourseWare",
    "channel": "Prof. Walter Lewin 8.01",
    "video_url": "https://www.youtube.com/watch?v=wWnfJ0-xXRE",
    "duration_minutes": 50,
    "verification_status": "verified_university",
    "difficulty": "introductory",
    "learning_objective": "Calculate free-body diagrams, tension forces, and frictional resistance in inertial frames."
  },
  {
    "id": "vid_phys_maxwell_equations",
    "subject_id": "subj_phys",
    "subject_name": "Physics",
    "topic_id": "top_phys_em",
    "topic_name": "Electromagnetism & Waves",
    "title": "Maxwell''s Equations and Electromagnetic Waves",
    "publisher": "Khan Academy",
    "channel": "Khan Academy Physics",
    "video_url": "https://www.youtube.com/watch?v=K40lNL3KsJ4",
    "duration_minutes": 22,
    "verification_status": "verified_educator",
    "difficulty": "intermediate",
    "learning_objective": "Integrate Gauss law, Faraday induction, and Ampère-Maxwell displacement currents."
  },
  {
    "id": "vid_econ_macro_gdp",
    "subject_id": "subj_econ",
    "subject_name": "Economics",
    "topic_id": "top_econ_macro",
    "topic_name": "Macroeconomics",
    "title": "Macroeconomics: GDP, Inflation and Unemployment",
    "publisher": "CrashCourse",
    "channel": "CrashCourse Economics",
    "video_url": "https://www.youtube.com/watch?v=d8uTB5XorBw",
    "duration_minutes": 12,
    "verification_status": "verified_educator",
    "difficulty": "introductory",
    "learning_objective": "Evaluate nominal vs real GDP adjustments, CPI price deflators, and structural unemployment."
  },
  {
    "id": "vid_cyber_crypto_basics",
    "subject_id": "subj_cyber",
    "subject_name": "Cybersecurity",
    "topic_id": "top_cyber_crypto",
    "topic_name": "Cryptography",
    "title": "Public Key Cryptography & RSA Algorithm",
    "publisher": "Computerphile",
    "channel": "Prof. Mike Pound",
    "video_url": "https://www.youtube.com/watch?v=GSIDS_lvRv4",
    "duration_minutes": 16,
    "verification_status": "verified_educator",
    "difficulty": "intermediate",
    "learning_objective": "Understand modular arithmetic, Euler''s totient function, and discrete logarithm one-way trapdoors."
  },
  {
    "id": "vid_eng_thermo_laws",
    "subject_id": "subj_eng",
    "subject_name": "Engineering",
    "topic_id": "top_eng_thermo",
    "topic_name": "Thermodynamics & Energy Systems",
    "title": "First and Second Laws of Thermodynamics",
    "publisher": "MIT OpenCourseWare",
    "channel": "MIT Thermodynamics",
    "video_url": "https://www.youtube.com/watch?v=4b8pG0E1p0E",
    "duration_minutes": 45,
    "verification_status": "verified_university",
    "difficulty": "intermediate",
    "learning_objective": "Analyze closed system energy balances, heat engine Carnot efficiency, and entropy production."
  }
]'::jsonb) AS v(
  id TEXT, subject_id TEXT, subject_name TEXT, topic_id TEXT, topic_name TEXT, title TEXT,
  publisher TEXT, channel TEXT, video_url TEXT, duration_minutes INTEGER,
  verification_status TEXT, difficulty TEXT, learning_objective TEXT
)
ON CONFLICT (id) DO NOTHING;
