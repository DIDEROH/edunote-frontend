import { Check } from "lucide-react";
import { formatDecimal } from "../utils/FormatDecimal";

/** Case cochée automatiquement (avertissement, blâme, exclusion définitive) */
const Tick = ({ on }) => (on ? <Check size={10} strokeWidth={3.5} className="mx-auto" aria-label="Oui" /> : null);

/**
 * BulletinBottomTable
 * Version avec APPRÉCIATIONS (CTBA, CBA, CA, CMA)
 * Conforme au modèle du bulletin camerounais.
 *
 * Discipline (data.discipline, saisie par le surveillant) : null tant
 * qu'elle n'est pas saisie pour le trimestre, les cases restent alors vides.
 * Avertissement (≥ 50 h) et blâme (≥ 80 h) de conduite : calculés par l'API
 * d'après les absences non justifiées.
 */
export default function BulletinBottomTable({ tdStyle, data }) {
  const discipline = data?.discipline;
  const value = (key) => (discipline ? discipline[key] : "");

  return (

    <div className="relative w-full">
      {/* NOM DE L'ELEVE EN FILLIGRAMME */}
      <div className="font-black text-gray-400/60  translate-middle uppercase text-md absolute z-0 left-1/2 bottom-0 -translate-x-1/2">
        {data?.StudentName}
      </div>  
  
      <table className="border-collapse border border-slate-400 w-full table-xs">

        <thead>
          <tr>
            <th className="border border-slate-800 p-1 bg-gray-400 text-black font-black text-[9px]" colSpan={4}>Discipline</th>
            <th className="border border-slate-800 p-1 bg-gray-400 text-black font-black text-[9px]" colSpan={4}>Travail de l'élève</th>
            <th className="border border-slate-800 p-1 bg-gray-400 text-black font-black text-[9px]" colSpan={4}>Profil de la classe</th>
          </tr>
        </thead>

        <tbody>
          {/* Ligne 1 */}

          <tr>
            <td className={`${tdStyle} w-3/24`}>Abs. non. J. (h)</td>
            <td className={`${tdStyle} w-1/24 text-center`}>{value("unjustified_absence_hours")}</td>
            <td className={`${tdStyle} w-3/24`}>Avertissement de conduite</td>
            <td className={`${tdStyle} w-1/24 text-center`}><Tick on={discipline?.conduct_warning} /></td>
            <td className={`${tdStyle} w-3/24`}>Total Général</td>
            <td className={`${tdStyle} w-1/24 text-center`}>{formatDecimal(data?.total)}</td>
            <td className={`${tdStyle} w-4/24 text-center`} colSpan={2}>Appréciations</td>
            <td className={`${tdStyle} w-4/24`} colSpan={2}>Moyenne générale</td>
            <td className={`${tdStyle} w-4/24 text-center`} colSpan={2}>{formatDecimal(data?.moyG)}</td>
          </tr>

          {/* Ligne 2 (début fusion verticale) */}
          <tr>
            <td className={`${tdStyle} w-3/24`} >Abs. J. (h)</td>
            <td className={`${tdStyle} w-1/24 text-center`} >{value("justified_absence_hours")}</td>
            <td className={`${tdStyle} w-3/24`} >Blâme de conduite</td>
            <td className={`${tdStyle} w-2/24 text-center`} ><Tick on={discipline?.conduct_blame} /></td>
            <td className={`${tdStyle} w-1/24`} >Coef</td>
            <td className={`${tdStyle} text-center w-2/24`} >{data?.coefs}</td>

            <td className={`${tdStyle} w-2/24 text-center font-light`} colSpan={2}>{data?.finalAppreciation}</td>

            <td className={`${tdStyle} w-4/24`}  colSpan={2}>[Min - Max]</td>
            <td className={`${tdStyle} w-4/24 text-center`} >[{formatDecimal(data?.minG)} - {formatDecimal(data?.maxG)}]</td>
          </tr>


          {/* 🔁 NOUVELLE LIGNE AVEC LA MÊME STRUCTURE */}
          <tr>
            <td className={`${tdStyle}`} >Retards (nombres de fois)</td>
            <td className={`${tdStyle} text-center`} >{value("lates")}</td>
            <td className={`${tdStyle}`} >Exclusions (jours)</td>
            <td className={`${tdStyle} text-center`} >{value("exclusion_days")}</td>
            <td className={`${tdStyle}`} >Moyenne Trim</td>
            <td className={`${tdStyle} text-center`} >{formatDecimal(data?.moyenne)}</td>

            <td className={`${tdStyle} text-center`}>RANG</td>
            <td className={`${tdStyle} text-center`}>{data?.rang}</td>

            <td className={`${tdStyle}`}  colSpan={2}>Nombres de Moyennes</td>
            <td className={`${tdStyle} text-center`} >{data?.success}</td>
          </tr>

          {/* 🔁 NOUVELLE LIGNE AVEC LA MÊME STRUCTURE */}
          <tr>
            <td className={`${tdStyle}`} >Consignes (heures)</td>
            <td className={`${tdStyle} text-center`} >{value("detention_hours")}</td>
            <td className={`${tdStyle}`} >Exclusion définitive</td>
            <td className={`${tdStyle} text-center`} ><Tick on={discipline?.permanent_exclusion} /></td>
            <td className={`${tdStyle}`} >COTE</td>
            <td className={`${tdStyle} text-center`} >{data?.cote}</td>

            <td className={`${tdStyle}`} colSpan={2}></td>

            <td className={`${tdStyle}`} colSpan={2}>Taux de reussite</td>
            <td className={`${tdStyle} text-center`}>{formatDecimal(data?.percent)}%</td>
          </tr>

        </tbody>

        <tfoot>
            <tr>
              {/* Rédigée automatiquement d'après les notes du trimestre (API : work_appreciation) */}
              <td className={`text-center align-top ${tdStyle}`} colSpan={3}>
                Appréciation du travail de l'élève (points forts et points à améliorer)
                <p className="mt-1 min-h-14 px-1 text-left text-[8px] leading-snug font-normal">{data?.workAppreciation}</p>
              </td>
              <td className={`text-center ${tdStyle}`} colSpan={2}>Visa du parent / Tuteur <br /><br /><br /><br /><br /></td>
              <td className={`text-center ${tdStyle}`} colSpan={3}>Nom et Visa du proffeseur principal<br /><br /><br /><br /><br /></td>
              <td className={`text-center ${tdStyle}`} colSpan={3}>Le Chef d'établissement<br /><br /><br /><br /><br /></td>
            </tr>
        </tfoot>

      </table>
    </div>

  );
}
