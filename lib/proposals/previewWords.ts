// What Test connection says of where each install was booked from (the proposal links), in plain
// words that match what the jobs will then do (docs/serviceminder-sync.md "Proposals"):
//  - the links read, the proposals too: the named installs show their proposal, the others ask the
//    office to choose one of the customer's accepted proposals;
//  - the links read, the proposals not: nothing is shown until ServiceMinder sends its proposals, and
//    nothing asks (there is nothing to choose from), so it says that;
//  - the links not read: each job asks the office to choose from the customer's accepted proposals
//    (serviceminder_links_read: a read that does not work is never "being read"), or, with no
//    proposals either, the jobs show none.
// Pure.
import { plural } from '@/lib/format';
import type { ProposalPreview, RootsPreview } from './sync';

const SM = 'ServiceMinder';

export interface LinksWords {
  tone: 'info' | 'warn';
  title: string;
  text: string;
  /** The test did not get to it (no time left after the appointments). */
  notChecked: boolean;
}

/** Test connection's words for the proposal links, given what it found of the proposals. */
export function linksPreviewWords(links: RootsPreview, proposals: ProposalPreview | null): LinksWords {
  // The proposals could not be read (not merely not checked): nothing can be shown or chosen yet.
  const noProposals = proposals !== null && !proposals.ok && !proposals.notChecked;
  if (!links.ok) {
    if (links.notChecked) {
      return {
        tone: 'info',
        title: 'Which proposal each install was booked from was not checked',
        text: `${links.error} The test itself went through. Each update reads it as usual.`,
        notChecked: true,
      };
    }
    return {
      tone: 'warn',
      title: 'Which proposal each install was booked from could not be read',
      text: `${links.error} The appointments are not affected. ${
        noProposals
          ? `Until both can be read, the jobs show no sold proposal.`
          : `Until it can be read, each job asks the office to choose its proposal from the customer’s accepted ones (one tap).`
      }`,
      notChecked: false,
    };
  }
  const names = links.installs === 1 ? 'names its' : 'name their';
  const unnamed = links.installs - links.named;
  const what = noProposals
    ? `${SM}’s proposals could not be read (see above), so the jobs show no sold proposal until they can be: nothing waits on these links meanwhile.`
    : `On their jobs, Koala shows that proposal: what was sold and the crew's scope. ${
        unnamed > 0
          ? `For ${plural(unnamed, 'install')} booked without one, the job asks the office to choose the proposal (one tap), or to say there is none. Koala never guesses.`
          : 'Nothing for the office to choose.'
      }`;
  return {
    tone: noProposals || (links.installs > 0 && links.named === 0) ? 'warn' : 'info',
    title: `${links.named} of ${plural(links.installs, 'install')} ${names} ${SM} proposal`,
    text: `${links.named} of ${plural(links.installs, 'install')} on these days ${names} ${SM} proposal. ${what}${
      links.complete ? '' : ` Not every appointment could be read: ${links.incomplete ?? 'the rest come with the updates.'}`
    }`,
    notChecked: false,
  };
}
