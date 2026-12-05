"use client";

import Image from "next/image";
import ParticleField from "@/components/ParticleField";
import { useTheme } from "@/context/ThemeContext";
import { useState, useRef, useEffect, type ReactNode } from "react";

const awardImages = [
  { src: "/awards/1.png", title: "대한민국디자인전람회 대통령상 (Grand Prize)" },
  { src: "/awards/7.jpg", title: "국립중앙과학관 공로상" },
  { src: "/awards/2.jpg", title: "Red Dot Design Award, Winner 2025" },
  { src: "/awards/3.png", title: "Asia Design Prize 2026, Winner" },
  { src: "/awards/4.png", title: "K-Design Award 2025, Gold Winner" },
  { src: "/awards/5.png", title: "부산국제디자인어워드 Silver" },
  { src: "/awards/6.png", title: "대전디자인어워드 금상" },
  { src: "/awards/8.jpg", title: "삼성전자 Best Design Awards 대상" },
  { src: "/awards/9.jpg", title: "삼성전자 대토론회 Excellent Idea" },
];

export default function About() {
  const { isWhite } = useTheme();
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxIdx(null);
      if (e.key === "ArrowRight") setLightboxIdx((i) => (i === null ? null : (i + 1) % awardImages.length));
      if (e.key === "ArrowLeft") setLightboxIdx((i) => (i === null ? null : (i - 1 + awardImages.length) % awardImages.length));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx]);

  const scrollBy = (dir: number) => {
    if (scrollerRef.current) {
      scrollerRef.current.scrollBy({ left: dir * scrollerRef.current.clientWidth * 0.8, behavior: "smooth" });
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden">
      <ParticleField pattern="grid" hue={0.15} density={380} />

      <div className="relative z-10 max-w-6xl mx-auto px-5 md:px-10 pt-10 md:pt-16 pb-24">

        {/* ── Header: compact portrait + name + bio ─────────────────── */}
        <header className="grid grid-cols-[112px_1fr] sm:grid-cols-[160px_1fr] md:grid-cols-[240px_1fr] gap-x-5 md:gap-x-12 gap-y-6 items-end pb-12 md:pb-16 border-b border-[#1a1a1a]">
          <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#111] border border-[#1a1a1a]">
            <Image
              src={isWhite ? "/pptx/profile_white.jpg" : "/pptx/profile_dark.jpg"}
              alt="고성찬 프로필 사진"
              fill
              priority
              sizes="(max-width: 640px) 112px, (max-width: 768px) 160px, 240px"
              className="object-cover object-top"
            />
          </div>

          <div className="min-w-0">
            <p className="about-label mb-3">About</p>
            <h1 className="text-3xl sm:text-4xl md:text-6xl font-semibold tracking-tight text-[#ededed] leading-[1.05]">
              고성찬
              <span className="block text-lg sm:text-xl md:text-2xl font-normal text-[#999] mt-2 tracking-normal">Sungchan Ko</span>
            </h1>
            <p className="hidden md:block text-lg text-[#ccc] mt-6">산업디자이너 · 서울과학기술대학교 산업디자인학과 조교수</p>
          </div>

          <div className="col-span-2 md:col-span-1 md:col-start-2 space-y-5">
            <p className="md:hidden text-base text-[#ccc]">산업디자이너 · 서울과학기술대학교 산업디자인학과 조교수</p>
            <p className="text-base md:text-lg text-[#ccc] leading-8 md:leading-9 max-w-[62ch]">
              삼성전자에서 16년간 로봇, AI, 가전 등 다양한 제품의 디자인을 담당했습니다.
              현재 서울과학기술대학교 산업디자인학과 교수로 재직하며 다음 세대의
              디자이너 양성에 힘쓰고 있습니다.
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
              <a href="mailto:sungchan@seoultech.ac.kr" className="text-[#ededed] underline underline-offset-4 decoration-[#8B5CF6]/60 hover:decoration-[#8B5CF6]">
                sungchan@seoultech.ac.kr
              </a>
              <span className="text-[#999]">Seoul National University of Science and Technology</span>
            </div>
          </div>
        </header>

        {/* ── Body: label column + content column ──────────────────── */}
        <div className="divide-y divide-[#1a1a1a]">

          <Section label="Education" ko="학력">
            <div className="grid sm:grid-cols-2 gap-6">
              <Item title="국민대학교" sub="기계자동차공학 공학사" />
              <Item title="홍익대학교" sub="스마트디자인엔지니어링 디자인석사" />
            </div>
          </Section>

          <Section label="Experience" ko="경력">
            <div className="grid sm:grid-cols-2 gap-6">
              <Item title="서울과학기술대학교" meta="2026 –" sub="산업디자인학과 조교수" />
              <Item title="삼성전자 삼성리서치" meta="2010 – 2026" sub="UXIL 제품 디자이너" />
            </div>
          </Section>

          <Section label="Specialization" ko="전문 분야">
            <div className="flex flex-wrap gap-2">
              {["Product Design", "Design Engineering", "UX Design", "Exhibition Design", "AI Design"].map((s) => (
                <span key={s} className="px-3.5 py-2 border border-[#2a2a2a] text-sm text-[#ccc]">
                  {s}
                </span>
              ))}
            </div>
          </Section>

          <Section label="Honors & Awards" ko="수상">
            <Rows
              items={[
                { year: "2025", title: "대한민국디자인전람회 대통령상" },
                { year: "2025", title: "국립중앙과학관 공로상" },
                { year: "2025", title: "Red Dot Design Award, Red Dot" },
                { year: "2025", title: "삼성전자 대토론회 우수상" },
                { year: "2025", title: "대전디자인어워드 금상" },
                { year: "2025", title: "부산국제디자인어워드 은상" },
                { year: "2024", title: "삼성전자 Best Design Awards, Experience 부문 대상" },
                { year: "2023", title: "삼성전자 대토론회 장려상" },
              ]}
            />

            {/* Certificate carousel */}
            <div className="mt-8 relative">
              <div
                ref={scrollerRef}
                className={`flex items-stretch gap-3 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-4 ${isWhite ? "scrollbar-light" : "scrollbar-dark"}`}
              >
                {awardImages.map((img, i) => (
                  <button
                    key={img.src}
                    onClick={() => setLightboxIdx(i)}
                    aria-label={`${img.title} 크게 보기`}
                    className={`snap-start shrink-0 relative group overflow-hidden border transition-colors ${isWhite ? "bg-[#f5f3ec] border-[#d8d4c8] hover:border-[#8B5CF6]/60" : "bg-[#0a0a0a] border-[#1a1a1a] hover:border-[#8B5CF6]/60"}`}
                    style={{ height: "clamp(180px, 22vw, 240px)" }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.src}
                      alt=""
                      className="h-full w-auto block transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black via-black/75 to-transparent px-3 pt-6 pb-2.5 text-left">
                      <p className="text-xs text-[#fafafa] leading-5">{img.title}</p>
                    </div>
                  </button>
                ))}
              </div>
              <button
                onClick={() => scrollBy(-1)}
                className="hidden md:flex absolute left-0 top-1/2 -translate-y-1/2 -translate-x-4 w-11 h-11 items-center justify-center bg-[#0a0a0a]/90 border border-[#2a2a2a] hover:border-[#8B5CF6] text-[#ccc] hover:text-white transition-colors text-xl"
                aria-label="이전 상장"
              >‹</button>
              <button
                onClick={() => scrollBy(1)}
                className="hidden md:flex absolute right-0 top-1/2 -translate-y-1/2 translate-x-4 w-11 h-11 items-center justify-center bg-[#0a0a0a]/90 border border-[#2a2a2a] hover:border-[#8B5CF6] text-[#ccc] hover:text-white transition-colors text-xl"
                aria-label="다음 상장"
              >›</button>
            </div>
          </Section>

          <Section label="CES Exhibition" ko="CES 전시">
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { year: "CES 2022", role: "Samsung Research\nDesign Director" },
                { year: "CES 2021", role: "Air Pocket\nDesign Director" },
                { year: "CES 2020", role: "GEMS\nProduct Designer" },
                { year: "CES 2019", role: "Samsung Bot\nProduct Designer" },
                { year: "CES 2018", role: "Samsung × Harman\nCockpit Designer" },
              ].map((c) => (
                <div key={c.year} className="p-4 md:p-5 border border-[#1a1a1a]">
                  <p className="font-mono text-[13px] text-[#a78bfa] mb-2">{c.year}</p>
                  <p className="text-[15px] text-[#ccc] whitespace-pre-line leading-6">{c.role}</p>
                </div>
              ))}
            </div>
          </Section>

          <Section label="Advisory" ko="자문 · 학회">
            <Rows
              items={[
                { year: "2026", title: "국무총리 자문위원 — 공공누리집 UI/UX 위원회 (정부24 · 코레일+ · 홈택스 개선)" },
                { year: "2026", title: "행정안전부 범정부 UX/UI 혁신단 자문위원" },
                { year: "2026", title: "서울시 서초구 공공디자인 자문위원" },
                { year: "2025", title: "산업통상부 산업기술기획평가원 기획위원" },
                { year: "", title: "한국디자인학회 기업분과 이사" },
                { year: "", title: "디자인융복합학회 교육분과 이사" },
                { year: "", title: "한국디자인혁신협회 AI 분과위원장" },
                { year: "", title: "한국디자인리서치학회 이사" },
              ]}
            />
          </Section>

          <Section label="Patents & Design Rights" ko="특허 · 디자인권">
            <div className="grid grid-cols-2 gap-3 md:gap-4">
              <div className="p-5 md:p-6 border border-[#1a1a1a]">
                <p className="text-4xl md:text-5xl font-light text-[#ededed] mb-3">11</p>
                <p className="text-sm md:text-[15px] text-[#ccc] leading-6">기술 특허 — 롤러블폰 상품화 구조, 조리기기 등 대표 발의</p>
              </div>
              <div className="p-5 md:p-6 border border-[#1a1a1a]">
                <p className="text-4xl md:text-5xl font-light text-[#ededed] mb-3">14</p>
                <p className="text-sm md:text-[15px] text-[#ccc] leading-6">디자인권 — 자동차 디자인 2건 등 대표 창작자 등록</p>
              </div>
            </div>
          </Section>

          <Section label="Talks" ko="강연 · 발표">
            <Rows
              items={[
                { year: "2025–26", title: "Future Design Forum 강연" },
                { year: "2026", title: "한국감성과학회 춘계국제학술대회 기조강연" },
                { year: "2025", title: "서울대, KAIST, 홍익대, 국민대, 건국대, 한예종, KDM+ 등 AI Workshop 진행" },
                { year: "2025", title: "한국기초조형학회 춘계국제학술대회 기조 강연" },
                { year: "2024", title: "삼성전자 전사 디자이너 대상 AI 특별 강연" },
                { year: "2024", title: "디자인융복합학회 가을 국제학술대회 주제 강연" },
                { year: "2024", title: "서울디자인재단 디자인리더 네트워크, 4인의 디자인리더 제품&AI 부문 대표 발제" },
                { year: "2024", title: "DDP 디자인론칭페어 멘토링, 특별 강연" },
              ]}
            />
          </Section>

          <Section label="Jury & Mentoring" ko="심사 · 멘토링">
            <Rows
              items={[
                { year: "2026", title: "광주 코리아디자인멤버십+ 7기 신입 선발 심사위원" },
                { year: "2025", title: "서울·인천 코리아디자인멤버십+ 6기 신입 선발 심사위원" },
                { year: "2023–25", title: "삼성디자인멤버십 Intensive course 제품디자인 튜터" },
                { year: "2023–25", title: "삼성디자인멤버십 M.E.P 제품디자인 멘토" },
                { year: "2024", title: "삼성디자인멤버십 33기 신입 채용 심사위원" },
                { year: "2024", title: "삼성전자 하반기 디자인 신입 채용 심사위원" },
                { year: "2024", title: "DDP 디자인론칭페어 베스트디자인 제품디자인 심사위원" },
                { year: "2024", title: "서울특별시 중소기업산업디자인개발지원사업 제품디자인 심사위원" },
              ]}
            />
          </Section>
        </div>
      </div>

      {/* Lightbox modal */}
      {lightboxIdx !== null && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-4 md:p-12"
          onClick={() => setLightboxIdx(null)}
        >
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxIdx(null); }}
            className="absolute top-4 right-4 md:top-8 md:right-8 w-10 h-10 flex items-center justify-center text-white/70 hover:text-white text-2xl font-light"
            aria-label="Close"
          >×</button>
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => (i === null ? null : (i - 1 + awardImages.length) % awardImages.length)); }}
            className="absolute left-2 md:left-8 top-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center text-white/70 hover:text-white text-3xl font-light"
            aria-label="Previous"
          >‹</button>
          <button
            onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => (i === null ? null : (i + 1) % awardImages.length)); }}
            className="absolute right-2 md:right-8 top-1/2 -translate-y-1/2 w-12 h-12 flex items-center justify-center text-white/70 hover:text-white text-3xl font-light"
            aria-label="Next"
          >›</button>
          <div className="relative w-full h-full flex flex-col items-center justify-center" onClick={(e) => e.stopPropagation()}>
            <div className="relative w-full h-[80vh] max-w-5xl">
              <Image
                src={awardImages[lightboxIdx].src}
                alt={awardImages[lightboxIdx].title}
                fill
                sizes="100vw"
                className="object-contain"
                unoptimized
              />
            </div>
            <div className="mt-4 text-center">
              <p className="font-mono text-sm text-[#a78bfa] mb-1">
                {String(lightboxIdx + 1).padStart(2, "0")} / {String(awardImages.length).padStart(2, "0")}
              </p>
              <p className="text-base text-white">{awardImages[lightboxIdx].title}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ label, ko, children }: { label: string; ko: string; children: ReactNode }) {
  return (
    <section className="grid md:grid-cols-[200px_1fr] gap-x-12 gap-y-5 py-10 md:py-14">
      <div>
        <h2 className="about-label">{label}</h2>
        <p className="text-sm text-[#999] mt-1.5">{ko}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Item({ title, sub, meta }: { title: string; sub: string; meta?: string }) {
  return (
    <div>
      <p className="text-base md:text-lg text-[#ededed] font-medium">{title}</p>
      {meta && <p className="font-mono text-[13px] text-[#999] mt-1">{meta}</p>}
      <p className="text-[15px] text-[#ccc] mt-1 leading-7">{sub}</p>
    </div>
  );
}

function Rows({ items }: { items: { year: string; title: string }[] }) {
  return (
    <ul>
      {items.map((a, i) => (
        <li key={i} className="grid grid-cols-[4.5rem_1fr] md:grid-cols-[5.5rem_1fr] gap-3 py-3 border-b border-[#1a1a1a] last:border-b-0">
          <span className="font-mono text-[13px] text-[#999] pt-0.5">{a.year}</span>
          <p className="text-[15px] md:text-base text-[#ededed] leading-7">{a.title}</p>
        </li>
      ))}
    </ul>
  );
}
