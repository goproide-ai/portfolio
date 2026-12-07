import Image from "next/image";
import HeadlineMapParticles from "@/components/particles/scenes/HeadlineMapParticles";
import type { City } from "@/components/particles/shapes";

/**
 * `city` is where the entry took place: its marker lights up on the particle
 * map while the entry is in focus (left out when the place is not one of the
 * map's cities). `headline` replaces a title too long for the particle
 * headline.
 */
type Entry = { year: string; title: string; city?: City; headline?: string };

const advisory: Entry[] = [
  { year: "2026", title: "국무총리 자문위원", city: "seoul" },
  { year: "2026", title: "행정안전부 범정부 UX/UI 혁신단 자문위원", city: "sejong" },
  { year: "2026", title: "서울시 서초구 공공디자인 자문위원", city: "seoul" },
  { year: "2026–2025", title: "산업통상부 정부 R&D 과제 기획/선정위원", city: "sejong" },
  { year: "2026–2025", title: "KDM+ 신입 채용 심사위원" },
  { year: "2025", title: "K-Design Award 제품디자인 심사위원", city: "seoul" },
  { year: "2025", title: "한국디자인진흥원 AI 디자인 자격시험 자문위원" },
  { year: "2025–2023", title: "삼성디자인멤버십 제품디자인 튜터", city: "seoul" },
  { year: "2024", title: "삼성디자인멤버십 33기 신입 채용 심사위원", city: "seoul" },
  { year: "2024", title: "삼성전자 하반기 디자인 신입 채용 심사위원", city: "seoul" },
  { year: "2024", title: "DDP 디자인론칭페어 베스트디자인 제품디자인 심사위원", city: "seoul" },
];

const KIA_HEADLINE = "기아 디자인 AI 포럼 — Design Beyond AI";

const lectures: Entry[] = [
  { year: "2026", title: "기아 디자인 AI 포럼 ‘Design Beyond AI’ — AI Design Workflow: Process and Cases", headline: KIA_HEADLINE },
  { year: "2026", title: "유엔환경계획(UNEP) 강연" },
  { year: "2026", title: "한국포장학회 추계국제학술대회 기조 강연", city: "jeju" },
  { year: "2026", title: "한국감성과학회 춘계국제학술대회 기조 강연", city: "seoul" },
  { year: "2026–2025", title: "산업통상부 Future Design Forum 강연", city: "seoul" },
  { year: "2026–2025", title: "서울대, KAIST, 홍익대, 국민대, 건국대, 한예종 등 AI 강연", city: "seoul" },
  { year: "2025", title: "경남정보대 창의융합포럼 — 'AI 시대, 디자이너의 역할'", city: "busan" },
  { year: "2025", title: "경북 디자인 AI 포럼 — 'Generation AI Mindset'", city: "andong" },
  { year: "2025", title: "광주디자인진흥원 AI 업스킬링 세미나 — 생성형 AI 디자인 프로세스", city: "gwangju" },
  { year: "2025", title: "한양대 ISDW 2025 국제 디자인 워크숍 강사", city: "seoul" },
  { year: "2025", title: "전북 디자인포럼 — '디자인 AI 또는 AI에 의한 디자인'", city: "jeonju" },
  { year: "2025", title: "한국기초조형학회 춘계국제학술대회 기조 강연" },
  { year: "2025–2024", title: "삼성전자 MX사업부, CDO, 의료기기사업부 등 주제 강연", city: "seoul" },
  { year: "2024", title: "삼성전자 전사 디자이너 대상 AI 강연", city: "seoul" },
  { year: "2024", title: "서울디자인재단 디자인리더 네트워크, 4인의 디자인리더 대표 발제", city: "seoul" },
  { year: "2024", title: "DDP 디자인론칭페어 멘토링/강연", city: "seoul" },
  { year: "2024", title: "코리아그래픽스 초청 강연" },
  { year: "2024", title: "대전디자인페스타 AI 디자인 성공포럼 연사", city: "daejeon" },
  { year: "2024", title: "대전디자인진흥원 생성형 AI 교육 강사", city: "daejeon" },
  { year: "2024", title: "건국대학교 산업디자인학과 Generative AI Design 워크숍", city: "seoul" },
];

type RecentLecture = {
  date: string;
  title: string;
  desc: string;
  city?: City;
  headline?: string;
  img?: string;
  pos?: string;
  unoptimized?: boolean;
  poster?: { kicker: string; headline: string; footer: string };
};

const recentLectures: RecentLecture[] = [
  {
    date: "2026.12.02 – 04",
    title: "제70회 한국포장학회 추계학술대회 기조강연",
    desc: "대회 주제: 디지털 전환 시대의 패키징 혁신 — AI, 지속가능 패키징과 순환경제 · 제주",
    city: "jeju",
    poster: {
      kicker: "2026 제70회 한국포장학회 추계학술대회 및 정기총회",
      headline: "디지털 전환 시대의\n패키징 혁신 : AI,\n지속가능 패키징과 순환경제",
      footer: "Packaging Innovation in the Era of Digital Transformation\n2026. 12. 02 – 12. 04 · 제주",
    },
  },
  {
    date: "2026.12.01",
    title: "Kia Design AI Forum — Design Beyond AI",
    desc: "주제: AI Design Workflow: Process and Cases · 기아디자인센터",
    headline: KIA_HEADLINE,
    img: "/pptx/lecture_kia.webp",
    pos: "object-top",
  },
  { date: "2026", title: "Future Design Forum", desc: "주제: MZ디자이너, AI를 이렇게 활용한다", city: "seoul", img: "/pptx/lecture_fdf.jpg", unoptimized: true },
  { date: "2026.06.19", title: "한국감성과학회 춘계학술대회 기조강연", desc: "주제: AI 시대의 감성 디렉팅", city: "seoul", img: "/pptx/lecture_koses.jpg", unoptimized: true },
  { date: "2026.04.01", title: "15회 부산관광 미래포럼", desc: "부산관광공사", city: "busan", img: "/pptx/lecture_busan.jpg", pos: "object-top" },
  { date: "2026.03.20", title: "Asia Design Prize 시상식 특별 강연", desc: "조선팰리스 강남", city: "seoul", img: "/pptx/lecture_asia.jpg" },
];

/** A list of entries; each row is an item of the particle graphic. */
function Entries({ items }: { items: Entry[] }) {
  return (
    <div className="space-y-px">
      {items.map((l, i) => (
        <div
          key={i}
          data-pitem
          data-ptitle={l.headline ?? l.title}
          data-city={l.city}
          className="flex items-baseline gap-4 md:gap-6 py-4 border-b border-[#1a1a1a] group hover:bg-white/[0.035] px-2 md:px-4 transition-colors"
        >
          <span className="font-mono text-[13px] text-[#999] w-[5.25rem] md:w-24 shrink-0">{l.year}</span>
          <p className="text-[15px] md:text-base text-[#ededed] leading-7">{l.title}</p>
        </div>
      ))}
    </div>
  );
}

export default function AIDesign() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <HeadlineMapParticles name="activities" fallback="Activities" />

      <div className="relative z-10 py-20 px-6">
        <div className="max-w-6xl mx-auto">
          {/* Header */}
          <div data-phead className="mb-16">
            {/* (On phones under 400 px the label closes up a little, so that
                the map emblem still fits beside it: see HeadlineMapParticles.) */}
            <p className="font-mono text-xs tracking-[0.2em] min-[400px]:tracking-[0.3em] text-[#8B5CF6] uppercase mb-4">Design + AI + Education</p>
            <h1 className="text-4xl md:text-5xl font-light tracking-tight mb-4">
              <span className="gradient-text">Activities</span>
            </h1>
            <p className="text-base text-[#ccc] max-w-2xl min-[900px]:max-w-[54%] leading-8">
              AI가 디자이너를 대체하는 것이 아니라, 복잡한 문제 해결을 위한 든든한
              동료가 되어주고 있습니다. 생성형 AI 디자인 프로세스 강연, 산업 자문,
              정부 R&D 기획 등 다양한 AI 디자인 관련 활동을 이어가고 있습니다.
            </p>
          </div>

          {/* Wide screens: the lists (and the closing section) keep to the
              left column; the particle headline and map live in the right
              one. The photo cards span the width, and the graphic fades
              under them. */}

          {/* Advisory & Jury */}
          <section className="mb-16 min-[900px]:max-w-[54%]">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Advisory & Jury
            </h2>
            <Entries items={advisory} />
          </section>

          {/* Lectures & Workshops */}
          <section className="mb-16 min-[900px]:max-w-[54%]">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Lectures & Workshops
            </h2>
            <Entries items={lectures} />
          </section>

          {/* Recent Lectures */}
          <section className="mb-16">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Recent Lectures
            </h2>
            <div className="grid sm:grid-cols-2 gap-6">
              {recentLectures.map((l) => (
                <div
                  key={l.title}
                  data-pitem="card"
                  data-ptitle={l.headline ?? l.title}
                  data-city={l.city}
                  className="group relative overflow-hidden bg-[#0a0a0a] border border-[#1a1a1a] hover:border-[#8B5CF6]/40 transition-colors"
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden">
                    {l.img ? (
                      <Image
                        src={l.img}
                        alt={l.title}
                        fill
                        unoptimized={l.unoptimized}
                        sizes="(max-width: 640px) 100vw, 50vw"
                        className={`object-cover ${l.pos ?? "object-center"} transition-transform duration-500 group-hover:scale-105`}
                      />
                    ) : (
                      <div
                        className="absolute inset-0 flex flex-col justify-between p-6 md:p-8"
                        style={{ background: "linear-gradient(160deg,#f3f8ff 0%,#dbe9fb 55%,#b9d4f3 100%)" }}
                      >
                        <p className="text-[13px] md:text-sm font-medium text-[#1d4f91]">{l.poster?.kicker}</p>
                        <p className="text-2xl md:text-3xl font-bold leading-snug text-[#0b2a55] whitespace-pre-line">{l.poster?.headline}</p>
                        <p className="text-[13px] md:text-sm text-[#1d4f91] leading-6 whitespace-pre-line">{l.poster?.footer}</p>
                      </div>
                    )}
                  </div>
                  <div className="p-5">
                    <p className="font-mono text-[13px] text-[#a78bfa] mb-2">{l.date}</p>
                    <h3 className="text-base md:text-lg text-white leading-7 mb-1">{l.title}</h3>
                    <p className="text-[15px] text-[#ccc] leading-7">{l.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Philosophy. Wide screens: tall enough that by the end of the
              page the last cards have scrolled clear of the map beside it. */}
          <section className="py-16 border-t border-[#1a1a1a] min-[900px]:max-w-[54%] min-[900px]:min-h-[60vh] min-[900px]:flex min-[900px]:flex-col min-[900px]:justify-center">
            <div className="max-w-3xl">
              <blockquote className="text-xl md:text-2xl font-light text-[#ccc] leading-relaxed mb-8">
                &ldquo;A designer who thrives in the era of AI&rdquo;
              </blockquote>
              {/* (Two across on phones; five while the section spans the
                  width, from md up to 900 px; three in the 54% column of
                  wide screens, and five again from xl. md, 56.25rem and xl
                  go by rem: with a larger default font (from about 18.75
                  px) there is no five-across band under 900 px, and the
                  chips keep to two until the column has room for three.) */}
              <div className="grid grid-cols-2 md:max-[900px]:grid-cols-5 min-[56.25rem]:grid-cols-3 xl:grid-cols-5 gap-3">
                {["Flexible\nAttitude","Complex\nContext","Prompt\nEngineering","Refined\nTaste","Detail\nObsession"].map((m) => (
                  <div key={m} className="p-3 border border-[#1a1a1a] hover:border-[#8B5CF6]/30 transition-colors">
                    <p className="text-xs font-mono text-[#8B5CF6] whitespace-pre-line leading-6">{m}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
