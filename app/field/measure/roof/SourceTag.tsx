// Where an area's satellite number came from (lib/roof/sources, the draft's roofSources): a small
// tag ("Satellite · High · Jun 2023", in the confidence's colour) and one line ("Garage ceiling 490
// sq ft, 18" eaves off, from faces 3 and 4. House checked by Pat."). On the area in the Areas step
// and on the office's job page. No hooks, so a server page can show it too.
import type { JobType } from '@/lib/pricing';
import { sourceDetail, sourceTag, type RoofSource } from '@/lib/roof/sources';
import { cx, Satellite, Tag, type TagTone } from '@/components/daymark';

const TONE: Record<RoofSource['confidence'], TagTone> = { high: 'ok', check: 'warn', low: 'bad' };

export function SourceTag({ source, jobType, className }: { source: RoofSource; jobType: JobType | string; className?: string }) {
  return (
    <div data-roof-source className={cx('space-y-1.5', className)}>
      <p>
        <span className="sr-only">Where this number came from: </span>
        <Tag tone={TONE[source.confidence]} icon={Satellite}>
          {sourceTag(source)}
        </Tag>
      </p>
      <p className="text-[14.5px] leading-snug font-semibold text-ink-2 [overflow-wrap:anywhere]">{sourceDetail(source, jobType)}</p>
    </div>
  );
}
