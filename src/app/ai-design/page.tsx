import Image from "next/image";
import ParticleField from "@/components/ParticleField";

export default function AIDesign() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <ParticleField pattern="grid" hue={0.45} density={720} />

      <div className="relative z-10 py-20 px-6">
        <div className="max-w-6xl mx-auto">
          {/* Header */}
          <div className="mb-16">
            <p className="font-mono text-xs tracking-[0.3em] text-[#8B5CF6] uppercase mb-4">Design + AI + Education</p>
            <h1 className="text-4xl md:text-5xl font-light tracking-tight mb-4">
              <span className="gradient-text">Activities</span>
            </h1>
            <p className="text-base text-[#ccc] max-w-2xl leading-8">
              AI가 디자이너를 대체하는 것이 아니라, 복잡한 문제 해결을 위한 든든한
              동료가 되어주고 있습니다. 생성형 AI 디자인 프로세스 강연, 산업 자문,
              정부 R&D 기획 등 다양한 AI 디자인 관련 활동을 이어가고 있습니다.
            </p>
          </div>

          {/* Advisory & Jury */}
          <section className="mb-16">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Advisory & Jury
            </h2>
            <div className="space-y-px">
              {[
                { year: "2026", title: "국무총리 자문위원 — 공공누리집 UI/UX 위원회 (정부24 · 코레일+ · 홈택스)" },
                { year: "2026", title: "행정안전부 범정부 UX/UI 혁신단 자문위원" },
                { year: "2026", title: "서울시 서초구 공공디자인 자문위원" },
                { year: "2026–2025", title: "산업통상부 정부 R&D 과제 기획/선정위원" },
                { year: "2026–2025", title: "KDM+ 신입 채용 심사위원" },
                { year: "2025", title: "K-Design Award 제품디자인 심사위원" },
                { year: "2025", title: "한국디자인진흥원 AI 디자인 자격시험 자문위원" },
                { year: "2025–2023", title: "삼성디자인멤버십 제품디자인 튜터" },
                { year: "2024", title: "삼성디자인멤버십 33기 신입 채용 심사위원" },
                { year: "2024", title: "삼성전자 하반기 디자인 신입 채용 심사위원" },
                { year: "2024", title: "DDP 디자인론칭페어 베스트디자인 제품디자인 심사위원" },
              ].map((l, i) => (
                <div key={i} className="flex items-baseline gap-4 md:gap-6 py-4 border-b border-[#1a1a1a] group hover:bg-[#111] px-2 md:px-4 transition-colors">
                  <span className="font-mono text-[13px] text-[#999] w-[5.25rem] md:w-24 shrink-0">{l.year}</span>
                  <p className="text-[15px] md:text-base text-[#ededed] leading-7">{l.title}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Lectures & Workshops */}
          <section className="mb-16">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Lectures & Workshops
            </h2>
            <div className="space-y-px">
              {[
                { year: "2026", title: "유엔환경계획(UNEP) 강연" },
                { year: "2026", title: "한국포장학회 추계국제학술대회 기조 강연" },
                { year: "2026", title: "한국감성과학회 춘계국제학술대회 기조 강연" },
                { year: "2026–2025", title: "산업통상부 Future Design Forum 강연" },
                { year: "2026–2025", title: "서울대, KAIST, 홍익대, 국민대, 건국대, 한예종 등 AI 강연" },
                { year: "2025", title: "경남정보대 창의융합포럼 — 'AI 시대, 디자이너의 역할'" },
                { year: "2025", title: "경북 디자인 AI 포럼 — 'Generation AI Mindset'" },
                { year: "2025", title: "광주디자인진흥원 AI 업스킬링 세미나 — 생성형 AI 디자인 프로세스" },
                { year: "2025", title: "한양대 ISDW 2025 국제 디자인 워크숍 강사" },
                { year: "2025", title: "전북 디자인포럼 — '디자인 AI 또는 AI에 의한 디자인'" },
                { year: "2025", title: "한국기초조형학회 춘계국제학술대회 기조 강연" },
                { year: "2025–2024", title: "삼성전자 MX사업부, CDO, 의료기기사업부 등 주제 강연" },
                { year: "2024", title: "삼성전자 전사 디자이너 대상 AI 강연" },
                { year: "2024", title: "서울디자인재단 디자인리더 네트워크, 4인의 디자인리더 대표 발제" },
                { year: "2024", title: "DDP 디자인론칭페어 멘토링/강연" },
                { year: "2024", title: "코리아그래픽스 초청 강연" },
                { year: "2024", title: "대전디자인페스타 AI 디자인 성공포럼 연사" },
                { year: "2024", title: "대전디자인진흥원 생성형 AI 교육 강사" },
                { year: "2024", title: "건국대학교 산업디자인학과 Generative AI Design 워크숍" },
              ].map((l, i) => (
                <div key={i} className="flex items-baseline gap-4 md:gap-6 py-4 border-b border-[#1a1a1a] group hover:bg-[#111] px-2 md:px-4 transition-colors">
                  <span className="font-mono text-[13px] text-[#999] w-[5.25rem] md:w-24 shrink-0">{l.year}</span>
                  <p className="text-[15px] md:text-base text-[#ededed] leading-7">{l.title}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Recent Lectures */}
          <section className="mb-16">
            <h2 className="font-mono text-xs tracking-[0.3em] text-[#38BDF8] uppercase mb-8 gradient-border-b pb-2">
              Recent Lectures
            </h2>
            <div className="grid md:grid-cols-2 gap-6">
              <div className="group relative overflow-hidden border border-[#1a1a1a] hover:border-[#8B5CF6]/40 transition-colors">
                <div className="relative aspect-[3/4] w-full">
                  <Image
                    src="/pptx/lecture_fdf.jpg"
                    alt="Future Design Forum 2026"
                    fill
                    unoptimized
                    className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-5">
                  <p className="font-mono text-[11px] text-[#8B5CF6] mb-2">2026</p>
                  <h3 className="text-sm text-white leading-6 mb-1">Future Design Forum</h3>
                  <p className="text-xs text-[#999] leading-6">주제: MZ디자이너, AI를 이렇게 활용한다</p>
                </div>
              </div>
              <div className="group relative overflow-hidden border border-[#1a1a1a] hover:border-[#8B5CF6]/40 transition-colors">
                <div className="relative aspect-[3/4] w-full">
                  <Image
                    src="/pptx/lecture_koses.jpg"
                    alt="한국감성과학회 춘계학술대회 기조강연"
                    fill
                    unoptimized
                    className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-5">
                  <p className="font-mono text-[11px] text-[#8B5CF6] mb-2">2026.06.19</p>
                  <h3 className="text-sm text-white leading-6 mb-1">한국감성과학회 춘계학술대회 기조강연</h3>
                  <p className="text-xs text-[#999] leading-6">주제: AI 시대의 감성 디렉팅</p>
                </div>
              </div>
              <div className="group relative overflow-hidden border border-[#1a1a1a] hover:border-[#8B5CF6]/40 transition-colors">
                <div className="relative aspect-[3/4] w-full">
                  <Image
                    src="/pptx/lecture_busan.jpg"
                    alt="부산관광 미래포럼"
                    fill
                    className="object-cover object-top transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-5">
                  <p className="font-mono text-[11px] text-[#8B5CF6] mb-2">2026.04.01</p>
                  <h3 className="text-sm text-white leading-6 mb-1">15회 부산관광 미래포럼</h3>
                  <p className="text-xs text-[#999] leading-6">부산관광공사</p>
                </div>
              </div>
              <div className="group relative overflow-hidden border border-[#1a1a1a] hover:border-[#8B5CF6]/40 transition-colors">
                <div className="relative aspect-[3/4] w-full">
                  <Image
                    src="/pptx/lecture_asia.jpg"
                    alt="Asia Design Prize 강연"
                    fill
                    className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-5">
                  <p className="font-mono text-[11px] text-[#8B5CF6] mb-2">2026.03.20</p>
                  <h3 className="text-sm text-white leading-6 mb-1">Asia Design Prize 시상식 특별 강연</h3>
                  <p className="text-xs text-[#999] leading-6">조선팰리스 강남</p>
                </div>
              </div>
            </div>
          </section>

          {/* Philosophy */}
          <section className="py-16 border-t border-[#1a1a1a]">
            <div className="max-w-3xl">
              <blockquote className="text-xl md:text-2xl font-light text-[#ccc] leading-relaxed mb-8">
                &ldquo;A designer who thrives in the era of AI&rdquo;
              </blockquote>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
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
