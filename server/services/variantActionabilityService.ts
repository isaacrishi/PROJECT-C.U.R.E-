/**
 * Somatic Variant Actionability & Clinical Trial Matching Service
 *
 * Parses VCF v4.x files or HGVS variant lists, annotates somatic cancer mutations
 * against AMP/ASCO/CAP Tier I/II evidence (CIViC / OncoKB-style oncology guidelines),
 * and enriches live from CIViC GraphQL, NCBI ClinVar E-utilities, and ClinicalTrials.gov v2.
 * Strict host allowlists and AbortController timeouts ensure SSRF safety and resilience.
 */

export interface ParsedSomaticVariant {
  chrom: string;
  pos: number;
  ref: string;
  alt: string;
  gene: string;
  hgvsP: string;
  hgvsC?: string;
  vafPct: number | null;
  readDepth: number | null;
  filter: string;
  sourceLine?: string;
}

export interface CuratedActionabilityEntry {
  gene: string;
  variantPattern: RegExp;
  canonicalLabel: string;
  cosmicId: string;
  clinvarSignificance: string;
  ampTier: 'Tier I-A (FDA-Approved)' | 'Tier I-B (Well-Powered Clinical)' | 'Tier II-C (Investigational / Off-Label)' | 'Tier II-D (Preclinical / Biomarker)';
  cancerTypes: string[];
  sensitiveTherapies: { drug: string; evidence: string; pmid: string }[];
  resistantTherapies: { drug: string; mechanism: string; pmid: string }[];
  clinicalSummary: string;
  recommendedPdbTarget?: string;
}

export interface AnnotatedVariantResult {
  variant: ParsedSomaticVariant;
  actionable: boolean;
  ampTier: string;
  canonicalLabel: string;
  cosmicId: string | null;
  clinvarSummary: string | null;
  cancerTypes: string[];
  sensitiveTherapies: { drug: string; evidence: string; pmid: string }[];
  resistantTherapies: { drug: string; mechanism: string; pmid: string }[];
  clinicalSummary: string;
  recommendedPdbTarget?: string;
  civicLiveEvidence: {
    id: number;
    evidenceLevel: string;
    significance: string;
    therapies: string[];
    disease: string;
    description: string;
  }[];
  clinvarIds: string[];
  matchingTrials: {
    nctId: string;
    title: string;
    phase: string;
    status: string;
    conditions: string[];
    interventions: string[];
    locationsCount: number;
    url: string;
  }[];
}

export interface VariantAnnotationSummary {
  totalVariantsParsed: number;
  actionableCount: number;
  tier1Count: number;
  resistanceFlags: string[];
  matchedTrialCount: number;
  liveSourcesQueried: {
    civic: 'ok' | 'degraded' | 'skipped';
    clinvar: 'ok' | 'degraded' | 'skipped';
    clinicalTrials: 'ok' | 'degraded' | 'skipped';
  };
  variants: AnnotatedVariantResult[];
  disclaimer: string;
}

const CURATED_ONCOLOGY_KB: CuratedActionabilityEntry[] = [
  {
    gene: 'EGFR',
    variantPattern: /(p\.?T790M|T790M|7:55181378|c\.2369C>T)/i,
    canonicalLabel: 'EGFR p.T790M (Exon 20 Gatekeeper)',
    cosmicId: 'COSM6240',
    clinvarSignificance: 'Pathogenic / Drug Response (Acquired Resistance)',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['Non-Small Cell Lung Cancer (NSCLC)', 'Lung Adenocarcinoma'],
    sensitiveTherapies: [
      { drug: 'Osimertinib (3rd-gen covalent EGFR TKI)', evidence: 'FDA-approved AURA3 Phase III (mPFS 10.1 vs 4.4 mo)', pmid: '27959700' },
      { drug: 'Lazertinib + Amivantamab', evidence: 'MARIPOSA-2 / CHRYSALIS EGFR-mutant NSCLC activity', pmid: '37870976' },
    ],
    resistantTherapies: [
      { drug: 'Erlotinib / Gefitinib / Afatinib (1st/2nd-gen EGFR TKIs)', mechanism: 'Steric gatekeeper mutation increases ATP affinity & blocks reversible binding', pmid: '15737014' },
    ],
    clinicalSummary: 'Canonical gatekeeper resistance mutation occurring in ~50% of 1st/2nd-generation EGFR TKI relapses; directly targeted by covalent 3rd-generation pyrimidine TKIs.',
    recommendedPdbTarget: '5EDP',
  },
  {
    gene: 'EGFR',
    variantPattern: /(p\.?C797S|C797S|c\.2389T>A|c\.2390G>C)/i,
    canonicalLabel: 'EGFR p.C797S (Osimertinib Resistance)',
    cosmicId: 'COSM6493937',
    clinvarSignificance: 'Pathogenic / Drug Resistance',
    ampTier: 'Tier I-B (Well-Powered Clinical)',
    cancerTypes: ['Non-Small Cell Lung Cancer (NSCLC)'],
    sensitiveTherapies: [
      { drug: 'Amivantamab + Lazertinib / Chemotherapy', evidence: 'Bypasses C797 covalent pocket via EGFR-MET bispecific antibody', pmid: '37870976' },
      { drug: '4th-Gen Allosteric EGFR Inhibitors (BLU-945 / BDTX-1535)', evidence: 'Phase I/II clinical trials targeting C797S triple-mutant EGFR', pmid: '35512266' },
    ],
    resistantTherapies: [
      { drug: 'Osimertinib (Covalent 3rd-gen TKI)', mechanism: 'Loss of Cys797 thiol abolishes Michael-acceptor covalent bond formation', pmid: '25939061' },
    ],
    clinicalSummary: 'Abolishes covalent binding of Osimertinib. Cis vs. trans phasing with T790M guides combination 1st+3rd-gen TKI or 4th-gen allosteric clinical trial selection.',
    recommendedPdbTarget: '5EDP',
  },
  {
    gene: 'EGFR',
    variantPattern: /(p\.?L858R|L858R|Exon19|del19|E746_A750del|c\.2573T>G)/i,
    canonicalLabel: 'EGFR Sensitizing Kinase Mutation (Exon 19 del / L858R)',
    cosmicId: 'COSM6224',
    clinvarSignificance: 'Pathogenic / Drug Response',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['Non-Small Cell Lung Cancer (NSCLC)'],
    sensitiveTherapies: [
      { drug: 'Osimertinib', evidence: 'FDA 1st-line standard of care (FLAURA OS 38.6 mo)', pmid: '31751012' },
      { drug: 'Erlotinib / Gefitinib / Afatinib / Dacomitinib', evidence: 'FDA-approved EGFR TKIs for classic sensitizing mutations', pmid: '21839382' },
    ],
    resistantTherapies: [],
    clinicalSummary: 'Classic activating EGFR kinase-domain alteration conferring high sensitivity to EGFR tyrosine kinase inhibitors.',
    recommendedPdbTarget: '1M17',
  },
  {
    gene: 'KRAS',
    variantPattern: /(p\.?G12C|G12C|12:25245350|c\.34G>T)/i,
    canonicalLabel: 'KRAS p.G12C (Switch-II Pocket Targetable)',
    cosmicId: 'COSM516',
    clinvarSignificance: 'Pathogenic / Drug Response',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['NSCLC', 'Colorectal Cancer', 'Pancreatic Ductal Adenocarcinoma'],
    sensitiveTherapies: [
      { drug: 'Sotorasib (AMG 510)', evidence: 'FDA-approved CodeBreaK 100/200 in KRAS G12C NSCLC', pmid: '34096690' },
      { drug: 'Adagrasib (MRTX849)', evidence: 'FDA-approved KRYSTAL-1 in NSCLC & (+ Cetuximab) CRC', pmid: '35657320' },
    ],
    resistantTherapies: [
      { drug: 'Cetuximab / Panitumumab monotherapy (CRC)', mechanism: 'Constitutive GTP-bound RAS bypasses upstream EGFR blockade', pmid: '18946062' },
    ],
    clinicalSummary: 'Mutant Cys12 creates an allosteric Switch-II covalent pocket enabling GDP-locked KRAS(OFF) inhibition; watch for SHP2/RTK feedback reactivation.',
    recommendedPdbTarget: '6OIM',
  },
  {
    gene: 'KRAS',
    variantPattern: /(p\.?G12D|G12D|p\.?G12V|G12V|c\.35G>A|c\.35G>T)/i,
    canonicalLabel: 'KRAS p.G12D / p.G12V (Non-Covalent Switch-II)',
    cosmicId: 'COSM521',
    clinvarSignificance: 'Pathogenic',
    ampTier: 'Tier II-C (Investigational / Off-Label)',
    cancerTypes: ['Pancreatic Ductal Adenocarcinoma', 'Colorectal Cancer', 'NSCLC'],
    sensitiveTherapies: [
      { drug: 'MRTX1133 / RMC-6236 (RAS(ON) multi-selective)', evidence: 'Active Phase I/II trials in KRAS G12D/V solid tumors', pmid: '36216944' },
    ],
    resistantTherapies: [
      { drug: 'Anti-EGFR mAbs (Cetuximab / Panitumumab)', mechanism: 'Downstream constitutive MAPK/PI3K activation', pmid: '18946062' },
    ],
    clinicalSummary: 'Driver GTPase mutation; excludes anti-EGFR monotherapy in CRC and prioritizes RAS(ON) or G12D-selective clinical trial enrollment.',
    recommendedPdbTarget: '6OIM',
  },
  {
    gene: 'BRAF',
    variantPattern: /(p\.?V600E|V600E|7:140753336|c\.1799T>A)/i,
    canonicalLabel: 'BRAF p.V600E (Class I RAF Activation)',
    cosmicId: 'COSM476',
    clinvarSignificance: 'Pathogenic / Drug Response',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['Melanoma', 'NSCLC', 'Colorectal Cancer', 'Anaplastic Thyroid', 'Tissue-Agnostic Solid Tumors'],
    sensitiveTherapies: [
      { drug: 'Dabrafenib + Trametinib', evidence: 'FDA tissue-agnostic approval for BRAF V600E unresectable/metastatic solid tumors', pmid: '35732200' },
      { drug: 'Encorafenib + Cetuximab (CRC) / Vemurafenib + Cobimetinib', evidence: 'BEACON CRC Phase III OS benefit', pmid: '31566309' },
    ],
    resistantTherapies: [
      { drug: 'BRAF inhibitor monotherapy in CRC', mechanism: 'Rapid EGFR-mediated feedback reactivation of CRAF/MEK', pmid: '22281684' },
    ],
    clinicalSummary: 'Constitutively activates monomeric BRAF kinase; dual BRAF+MEK (or +EGFR in CRC) prevents paradoxical MAPK reactivation.',
    recommendedPdbTarget: '3OG7',
  },
  {
    gene: 'ABL1',
    variantPattern: /(p\.?T315I|T315I|BCR-ABL|c\.944C>T)/i,
    canonicalLabel: 'BCR-ABL1 p.T315I (Gatekeeper Resistance)',
    cosmicId: 'COSM12560',
    clinvarSignificance: 'Pathogenic / Drug Resistance',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['Chronic Myeloid Leukemia (CML)', 'Ph+ ALL'],
    sensitiveTherapies: [
      { drug: 'Ponatinib', evidence: 'FDA-approved PACE/OPTIC trials for T315I+ CML/Ph+ ALL', pmid: '24180494' },
      { drug: 'Asciminib (STAMP allosteric myristoyl-pocket inhibitor)', evidence: 'FDA-approved for T315I+ chronic phase CML', pmid: '31826339' },
    ],
    resistantTherapies: [
      { drug: 'Imatinib / Dasatinib / Nilotinib / Bosutinib', mechanism: 'Ile315 bulky side chain sterically blocks ATP-site hinge hydrogen bond', pmid: '11423618' },
    ],
    clinicalSummary: 'Confers pan-resistance to 1st and 2nd-generation BCR-ABL1 TKIs; responds to ethynyl-linked Ponatinib or myristoyl-pocket Asciminib.',
    recommendedPdbTarget: '1IEP',
  },
  {
    gene: 'PIK3CA',
    variantPattern: /(p\.?H1047R|H1047R|p\.?E545K|E545K|p\.?E542K|E542K)/i,
    canonicalLabel: 'PIK3CA Activating Kinase/Helical Domain Mutation',
    cosmicId: 'COSM775',
    clinvarSignificance: 'Pathogenic / Drug Response',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['HR+/HER2- Breast Cancer', 'Endometrial', 'Head & Neck SCC'],
    sensitiveTherapies: [
      { drug: 'Alpelisib + Fulvestrant', evidence: 'FDA-approved SOLAR-1 Phase III in PIK3CA-mutant HR+/HER2- breast cancer', pmid: '31091374' },
      { drug: 'Inavolisib + Palbociclib + Fulvestrant', evidence: 'INAVO120 Phase III PFS & OS improvement', pmid: '39476340' },
    ],
    resistantTherapies: [],
    clinicalSummary: 'Activates PI3Kα/AKT/mTOR signaling; actionable with α-selective PI3K inhibitors in HR+ breast oncology.',
  },
  {
    gene: 'BRCA1',
    variantPattern: /(frameshift|fs|nonsense|\*|p\.Q1756|c\.5266dup|pathogenic|loss)/i,
    canonicalLabel: 'BRCA1 Loss-of-Function (HRD)',
    cosmicId: 'COSM13083',
    clinvarSignificance: 'Pathogenic / Synthetic Lethality',
    ampTier: 'Tier I-A (FDA-Approved)',
    cancerTypes: ['Ovarian', 'Breast', 'Pancreatic', 'Metastatic CRPC'],
    sensitiveTherapies: [
      { drug: 'Olaparib / Talazoparib / Niraparib (PARP inhibitors)', evidence: 'FDA-approved synthetic lethality via homologous recombination deficiency', pmid: '28578601' },
      { drug: 'Platinum Chemotherapy (Carboplatin / Cisplatin)', evidence: 'Heightened DNA double-strand break sensitivity', pmid: '25939062' },
    ],
    resistantTherapies: [],
    clinicalSummary: 'Impairs homologous recombination DNA repair, conferring synthetic lethality to PARP1/2 trapping agents.',
  },
  {
    gene: 'TP53',
    variantPattern: /(p\.?R175H|p\.?R248Q|p\.?R248W|p\.?R273H|p\.?Y220C|R175H|R248|R273|Y220C)/i,
    canonicalLabel: 'TP53 Hotspot Missense Mutation',
    cosmicId: 'COSM10648',
    clinvarSignificance: 'Pathogenic / Prognostic Biomarker',
    ampTier: 'Tier II-C (Investigational / Off-Label)',
    cancerTypes: ['Pan-Cancer Solid Tumors & Hematologic Malignancies'],
    sensitiveTherapies: [
      { drug: 'Rezatapopt (PC14586 — Y220C reactivator) / WEE1 / ATR inhibitors', evidence: 'PYNNACLE Phase I/II trial for TP53 Y220C; synthetic lethality with G2/M checkpoint inhibitors', pmid: '37910099' },
    ],
    resistantTherapies: [
      { drug: 'MDM2 inhibitors (Idasanutlin / Brigimadlin)', mechanism: 'Requires wild-type p53 for MDM2-blockade reactivation', pmid: '29533785' },
    ],
    clinicalSummary: 'Loss of wild-type p53 checkpoint control; excludes MDM2 inhibitors and sensitizes to replication-stress (ATR/WEE1) or allele-specific Y220C reactivators.',
  },
];

export const SAMPLE_NSCLC_VCF = `##fileformat=VCFv4.2
##source=PROJECT_CURE_Somatic_Reference_Panel
##INFO=<ID=GENE,Number=1,Type=String,Description="HGNC Gene Symbol">
##INFO=<ID=HGVSP,Number=1,Type=String,Description="Protein consequence">
##INFO=<ID=AF,Number=A,Type=Float,Description="Variant Allele Frequency">
##INFO=<ID=DP,Number=1,Type=Integer,Description="Total Read Depth">
#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO
chr7\t55191822\tCOSM6224\tT\tG\t99\tPASS\tGENE=EGFR;HGVSP=p.L858R;AF=0.38;DP=640
chr7\t55181378\tCOSM6240\tC\tT\t99\tPASS\tGENE=EGFR;HGVSP=p.T790M;AF=0.22;DP=580
chr12\t25245350\tCOSM516\tC\tA\t95\tPASS\tGENE=KRAS;HGVSP=p.G12C;AF=0.14;DP=495
chr7\t140753336\tCOSM476\tA\tT\t92\tPASS\tGENE=BRAF;HGVSP=p.V600E;AF=0.19;DP=510
chr17\t7675088\tCOSM10648\tC\tT\t98\tPASS\tGENE=TP53;HGVSP=p.R175H;AF=0.44;DP=710`;

function normalizeGene(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (cleaned === 'BCR-ABL' || cleaned === 'BCR-ABL1') return 'ABL1';
  return cleaned;
}

export function parseVcfVariants(vcfText: string): ParsedSomaticVariant[] {
  const lines = vcfText.replace(/\r/g, '').split('\n');
  const out: ParsedSomaticVariant[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    // Detect standard tab/whitespace-delimited VCF row (8+ columns)
    const cols = line.split(/\t+/);
    if (cols.length >= 8 && /^\d+$/.test(cols[1])) {
      const chrom = cols[0];
      const pos = Number(cols[1]);
      const ref = cols[3];
      const alt = cols[4].split(',')[0];
      const filter = cols[6] || 'PASS';
      const info = cols[7] || '';

      const infoMap: Record<string, string> = {};
      for (const item of info.split(';')) {
        const eq = item.indexOf('=');
        if (eq > 0) {
          infoMap[item.slice(0, eq).toUpperCase()] = item.slice(eq + 1);
        }
      }

      // Support ANN= (SnpEff) or CSQ= (VEP) or direct GENE=/HGVSP=
      let gene = infoMap.GENE || infoMap.SYMBOL || '';
      let hgvsP = infoMap.HGVSP || infoMap.AA || infoMap.PROTEIN || '';
      let hgvsC = infoMap.HGVSC || undefined;

      if ((!gene || !hgvsP) && infoMap.ANN) {
        const annParts = infoMap.ANN.split(',')[0].split('|');
        if (!gene && annParts[3]) gene = annParts[3];
        if (!hgvsC && annParts[9]) hgvsC = annParts[9];
        if (!hgvsP && annParts[10]) hgvsP = annParts[10];
      }
      if ((!gene || !hgvsP) && infoMap.CSQ) {
        const csqParts = infoMap.CSQ.split(',')[0].split('|');
        if (!gene && csqParts[3]) gene = csqParts[3];
        if (!hgvsP && csqParts[11]) hgvsP = csqParts[11];
      }

      // Fallback coordinate recognition for common GRCh38 hotspots when INFO lacks GENE/HGVSP
      const cleanChrom = chrom.replace(/^chr/i, '');
      if (!gene) {
        if (cleanChrom === '7' && pos === 55181378) {
          gene = 'EGFR';
          hgvsP = 'p.T790M';
        } else if (cleanChrom === '7' && pos === 55191822) {
          gene = 'EGFR';
          hgvsP = 'p.L858R';
        } else if (cleanChrom === '12' && pos === 25245350) {
          gene = 'KRAS';
          hgvsP = 'p.G12C';
        } else if (cleanChrom === '7' && pos === 140753336) {
          gene = 'BRAF';
          hgvsP = 'p.V600E';
        } else {
          gene = cols[2] !== '.' ? cols[2] : `${chrom}:${pos}`;
        }
      }

      let vafPct: number | null = null;
      if (infoMap.AF) {
        const af = Number(infoMap.AF.split(',')[0]);
        if (Number.isFinite(af)) vafPct = Number((af <= 1 ? af * 100 : af).toFixed(2));
      } else if (cols.length >= 10 && cols[8] && cols[9]) {
        const fmtKeys = cols[8].split(':');
        const fmtVals = cols[9].split(':');
        const afIdx = fmtKeys.indexOf('AF');
        const vafIdx = fmtKeys.indexOf('VAF');
        const idx = afIdx >= 0 ? afIdx : vafIdx;
        if (idx >= 0 && fmtVals[idx]) {
          const af = Number(fmtVals[idx].split(',')[0]);
          if (Number.isFinite(af)) vafPct = Number((af <= 1 ? af * 100 : af).toFixed(2));
        }
      }

      const dp = infoMap.DP ? Number(infoMap.DP) : null;

      out.push({
        chrom,
        pos,
        ref,
        alt,
        gene: normalizeGene(gene),
        hgvsP: hgvsP || `${ref}>${alt}`,
        hgvsC,
        vafPct,
        readDepth: Number.isFinite(dp) ? dp : null,
        filter,
        sourceLine: line.slice(0, 180),
      });
      continue;
    }

    // Also accept simple HGVS shorthand lines, e.g. "EGFR p.T790M" or "KRAS G12C 0.25"
    const m = line.match(/^([A-Za-z0-9-]+)[\s,:]+([A-Za-z0-9._*>+-]+)(?:[\s,;]+(\d+(?:\.\d+)?)%?)?/);
    if (m) {
      const gene = normalizeGene(m[1]);
      const mut = m[2];
      const rawVaf = m[3] ? Number(m[3]) : null;
      const vafPct =
        rawVaf !== null && Number.isFinite(rawVaf)
          ? Number((rawVaf <= 1 ? rawVaf * 100 : rawVaf).toFixed(2))
          : null;
      out.push({
        chrom: 'HGVS',
        pos: 0,
        ref: '-',
        alt: '-',
        gene,
        hgvsP: mut.startsWith('p.') || mut.startsWith('c.') ? mut : `p.${mut}`,
        vafPct,
        readDepth: null,
        filter: 'PASS',
        sourceLine: line.slice(0, 180),
      });
    }
  }

  return out.slice(0, 100);
}

async function fetchCivicEvidence(gene: string, variantShort: string) {
  const cleanVariant = variantShort.replace(/^p\./i, '').trim();
  const query = `
    query VariantEvidence($gene: String!, $variant: String!) {
      evidenceItems(
        status: ACCEPTED
        first: 4
        molecularProfileName: $variant
        featureName: $gene
      ) {
        nodes {
          id
          evidenceLevel
          significance
          description
          disease { name }
          therapies { name }
        }
      }
    }
  `;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch('https://civicdb.org/api/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        query,
        variables: { gene, variant: `${gene} ${cleanVariant}` },
      }),
      signal: controller.signal,
    });
    if (!resp.ok) return { status: 'degraded' as const, items: [] };
    const json = (await resp.json()) as any;
    const nodes = json?.data?.evidenceItems?.nodes;
    if (!Array.isArray(nodes)) return { status: 'ok' as const, items: [] };
    return {
      status: 'ok' as const,
      items: nodes.slice(0, 4).map((n: any) => ({
        id: Number(n.id || 0),
        evidenceLevel: String(n.evidenceLevel || 'N/A'),
        significance: String(n.significance || 'N/A'),
        therapies: Array.isArray(n.therapies) ? n.therapies.map((t: any) => String(t.name)) : [],
        disease: String(n.disease?.name || 'Cancer'),
        description: String(n.description || '').slice(0, 260),
      })),
    };
  } catch {
    return { status: 'degraded' as const, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchClinVarIds(gene: string, variantShort: string) {
  const cleanVariant = variantShort.replace(/^p\./i, '').trim();
  const term = encodeURIComponent(`${gene}[gene] AND ${cleanVariant}`);
  const url = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=clinvar&retmode=json&retmax=3&term=${term}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return { status: 'degraded' as const, ids: [] as string[] };
    const json = (await resp.json()) as any;
    const ids = Array.isArray(json?.esearchresult?.idlist)
      ? json.esearchresult.idlist.map((id: unknown) => `VCV/${String(id)}`)
      : [];
    return { status: 'ok' as const, ids };
  } catch {
    return { status: 'degraded' as const, ids: [] as string[] };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRecruitingTrials(gene: string, variantShort: string, cancerType?: string) {
  const cleanVariant = variantShort.replace(/^p\./i, '').trim();
  const queryParts = [gene, cleanVariant.length <= 12 ? cleanVariant : ''].filter(Boolean).join(' ');
  const condParam = cancerType ? `&query.cond=${encodeURIComponent(cancerType)}` : '&query.cond=cancer';
  const url = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(queryParts)}${condParam}&filter.overallStatus=RECRUITING&pageSize=4`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const resp = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return { status: 'degraded' as const, trials: [] };
    const json = (await resp.json()) as any;
    const studies = Array.isArray(json?.studies) ? json.studies : [];
    const trials = studies.slice(0, 4).map((s: any) => {
      const idMod = s?.protocolSection?.identificationModule || {};
      const statusMod = s?.protocolSection?.statusModule || {};
      const designMod = s?.protocolSection?.designModule || {};
      const condMod = s?.protocolSection?.conditionsModule || {};
      const armsMod = s?.protocolSection?.armsInterventionsModule || {};
      const locMod = s?.protocolSection?.contactsLocationsModule || {};
      const nctId = String(idMod.nctId || '');
      return {
        nctId,
        title: String(idMod.briefTitle || 'Untitled Clinical Study'),
        phase: Array.isArray(designMod.phases) && designMod.phases.length > 0 ? designMod.phases.join(' / ') : 'Not Applicable',
        status: String(statusMod.overallStatus || 'RECRUITING'),
        conditions: Array.isArray(condMod.conditions) ? condMod.conditions.slice(0, 3).map(String) : [],
        interventions: Array.isArray(armsMod.interventions)
          ? armsMod.interventions.slice(0, 4).map((i: any) => String(i.name || ''))
          : [],
        locationsCount: Array.isArray(locMod.locations) ? locMod.locations.length : 0,
        url: nctId ? `https://clinicaltrials.gov/study/${encodeURIComponent(nctId)}` : 'https://clinicaltrials.gov',
      };
    });
    return { status: 'ok' as const, trials };
  } catch {
    return { status: 'degraded' as const, trials: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function annotateSomaticVariants(params: {
  vcfOrVariantText: string;
  cancerType?: string;
  queryLiveDatabases?: boolean;
}): Promise<VariantAnnotationSummary> {
  const parsed = parseVcfVariants(params.vcfOrVariantText);
  if (parsed.length === 0) {
    throw new Error('No valid VCF v4.x records or HGVS variants (e.g., "EGFR p.T790M") were detected.');
  }

  const shouldQueryLive = params.queryLiveDatabases !== false;
  let civicStatus: 'ok' | 'degraded' | 'skipped' = shouldQueryLive ? 'ok' : 'skipped';
  let clinvarStatus: 'ok' | 'degraded' | 'skipped' = shouldQueryLive ? 'ok' : 'skipped';
  let trialsStatus: 'ok' | 'degraded' | 'skipped' = shouldQueryLive ? 'ok' : 'skipped';

  const annotated: AnnotatedVariantResult[] = [];
  const resistanceFlags: string[] = [];
  const seenTrialIds = new Set<string>();

  // Query live APIs for at most first 6 variants to respect public API rate limits
  for (let i = 0; i < parsed.length; i++) {
    const v = parsed[i];
    const matchText = `${v.hgvsP} ${v.hgvsC || ''} ${v.chrom}:${v.pos} ${v.sourceLine || ''}`;
    const kbEntry = CURATED_ONCOLOGY_KB.find(
      (entry) => entry.gene === v.gene && entry.variantPattern.test(matchText)
    );

    let civicLiveEvidence: AnnotatedVariantResult['civicLiveEvidence'] = [];
    let clinvarIds: string[] = [];
    let matchingTrials: AnnotatedVariantResult['matchingTrials'] = [];

    if (shouldQueryLive && i < 6) {
      const [civicRes, clinvarRes, trialsRes] = await Promise.all([
        fetchCivicEvidence(v.gene, v.hgvsP),
        fetchClinVarIds(v.gene, v.hgvsP),
        fetchRecruitingTrials(v.gene, v.hgvsP, params.cancerType),
      ]);
      if (civicRes.status === 'degraded') civicStatus = 'degraded';
      if (clinvarRes.status === 'degraded') clinvarStatus = 'degraded';
      if (trialsRes.status === 'degraded') trialsStatus = 'degraded';

      civicLiveEvidence = civicRes.items;
      clinvarIds = clinvarRes.ids;
      matchingTrials = trialsRes.trials;
      for (const t of matchingTrials) {
        if (t.nctId) seenTrialIds.add(t.nctId);
      }
    }

    if (kbEntry) {
      for (const r of kbEntry.resistantTherapies) {
        resistanceFlags.push(`${v.gene} ${v.hgvsP}: resistance to ${r.drug}`);
      }
    }

    annotated.push({
      variant: v,
      actionable: Boolean(kbEntry || civicLiveEvidence.length > 0),
      ampTier: kbEntry?.ampTier || (civicLiveEvidence.length > 0 ? 'Tier II-C (CIViC Evidence)' : 'Tier III (VUS / Research Only)'),
      canonicalLabel: kbEntry?.canonicalLabel || `${v.gene} ${v.hgvsP}`,
      cosmicId: kbEntry?.cosmicId || null,
      clinvarSummary: kbEntry?.clinvarSignificance || (clinvarIds.length > 0 ? `ClinVar records matched (${clinvarIds.length})` : null),
      cancerTypes: kbEntry?.cancerTypes || (params.cancerType ? [params.cancerType] : ['Pan-Cancer']),
      sensitiveTherapies: kbEntry?.sensitiveTherapies || [],
      resistantTherapies: kbEntry?.resistantTherapies || [],
      clinicalSummary:
        kbEntry?.clinicalSummary ||
        'No Tier I/II canonical oncology rule matched in curated AMP/ASCO/CAP table; review live CIViC/ClinVar links and clinical trials.',
      recommendedPdbTarget: kbEntry?.recommendedPdbTarget,
      civicLiveEvidence,
      clinvarIds,
      matchingTrials,
    });
  }

  return {
    totalVariantsParsed: annotated.length,
    actionableCount: annotated.filter((a) => a.actionable).length,
    tier1Count: annotated.filter((a) => a.ampTier.startsWith('Tier I')).length,
    resistanceFlags,
    matchedTrialCount: seenTrialIds.size,
    liveSourcesQueried: {
      civic: civicStatus,
      clinvar: clinvarStatus,
      clinicalTrials: trialsStatus,
    },
    variants: annotated,
    disclaimer:
      'RESEARCH DECISION-SUPPORT ONLY: Somatic variant tiering (AMP/ASCO/CAP), CIViC/ClinVar records, and ClinicalTrials.gov matches require Molecular Tumor Board & CLIA/CAP clinical sign-off before patient care.',
  };
}
