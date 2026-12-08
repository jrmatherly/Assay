/**
 * Hand-written skill names, applied at lookup time by `skillAliases` and `jobSkillMatches`
 * (`skill-terms.ts`), so editing a list needs no `job_search_terms` rebuild, except
 * `COMPOUND_SKILLS`: `jobSearchTerms` reads it too, so editing it changes stored terms and needs the
 * fill's rewrite mode (`{ "mode": "rewrite" }`). Plain literals: this file imports nothing from
 * `skill-terms.ts`, and the tests check the normalized keys.
 */

/** Each group names one skill: every member is another name for every other, and no member is in two groups. */
export const SKILL_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["PostgreSQL", "Postgres"],
  ["JavaScript", "JS", "ECMAScript"],
  ["TypeScript", "TS"],
  ["Node.js", "Node", "NodeJS"],
  ["React", "React.js", "ReactJS"],
  ["Vue", "Vue.js", "VueJS"],
  ["Next.js", "NextJS"],
  ["Kubernetes", "K8s"],
  ["Go", "Golang"],
  ["AWS", "Amazon Web Services"],
  ["GCP", "Google Cloud Platform", "Google Cloud"],
  ["Azure", "Microsoft Azure"],
  ["S3", "Amazon S3", "AWS S3"],
  ["Kafka", "Apache Kafka"],
  ["Spark", "Apache Spark"],
  ["Airflow", "Apache Airflow"],
  ["NiFi", "Apache NiFi"],
  ["Flink", "Apache Flink"],
  ["Redshift", "Amazon Redshift"],
  ["DynamoDB", "Amazon DynamoDB"],
  ["EKS", "Amazon EKS", "AWS EKS"],
  ["EMR", "Amazon EMR"],
  ["Athena", "Amazon Athena", "AWS Athena"],
  ["Glue", "AWS Glue"],
  ["AKS", "Azure Kubernetes Service"],
  ["SQL Server", "Microsoft SQL Server", "MSSQL"],
  ["T-SQL", "Transact-SQL"],
  ["CI/CD", "Continuous Integration/Continuous Delivery"],
  ["LLM", "LLMs", "Large Language Models", "Large Language Model"],
  ["RAG", "Retrieval-Augmented Generation"],
  ["GenAI", "Generative AI"],
  ["ML", "Machine Learning"],
  ["AI", "Artificial Intelligence"],
  ["REST", "REST API", "REST APIs", "RESTful", "RESTful APIs"],
  ["Tailwind", "Tailwind CSS"],
  ["MongoDB", "Mongo"],
  ["Elasticsearch", "Elastic Search"],
  ["OAuth", "OAuth2", "OAuth 2.0"],
  ["C#", "CSharp"],
  [".NET", "dotnet"],
  ["ETL/ELT", "ELT/ETL"],
  ["Excel", "MS Excel", "Microsoft Excel"],
  ["Word", "MS Word", "Microsoft Word"],
  ["PowerPoint", "MS PowerPoint", "Microsoft PowerPoint"],
  ["MS Office", "Microsoft Office"],
];

/**
 * One-way aliases, keyed by `normalizeSkill`, appended after a skill's group members: a `.NET`
 * user matches ASP.NET postings, but an ASP.NET user does not match every `.NET` job.
 */
export const DIRECTED_ALIASES: Readonly<Record<string, readonly string[]>> = {
  net: ["ASP.NET", ".NET Core", ".NET Framework"],
};

/**
 * Job skills that are a different skill from the shorter one inside them: React is not React Native.
 * `jobSearchTerms` leaves out a word that only heads one of these, so editing this list changes
 * stored terms: run the fill's rewrite mode (`{ "mode": "rewrite" }`) after the deploy.
 */
export const COMPOUND_SKILLS: readonly string[] = ["React Native", "Snowflake Schema"];

/**
 * Keys too common as plain words, or with another meaning, to find in prose ("net" from ".NET",
 * "emr" for medical records, "rag" for red/amber/green status). They still match listed skills.
 */
export const TEXT_UNSAFE_KEYS: ReadonlySet<string> = new Set([
  "net",
  "node",
  "rest",
  "glue",
  "athena",
  "word",
  "emr",
  "rag",
]);
