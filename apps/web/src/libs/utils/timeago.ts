import {
  createTimeAgo as createTimeAgoPrimitive,
  DateInit,
} from "@solid-primitives/date";
import { Accessor } from "solid-js";
import { formatRelative } from "date-fns/formatRelative";
import { formatDistance } from "date-fns/formatDistance";
import { enUS } from "date-fns/locale/en-US";
import { zhCN } from "date-fns/locale/zh-CN";
import { zhTW } from "date-fns/locale/zh-TW";
import { ja } from "date-fns/locale/ja";
import { es } from "date-fns/locale/es";
import { ko } from "date-fns/locale/ko";
import { fr } from "date-fns/locale/fr";
import { de } from "date-fns/locale/de";
import { t } from "@/i18n";
import { resolvedLocale } from "@/libs/state/app-locale";
type MaybeAccessor<T> = T | Accessor<T>;

const locale = {
  "en-us": enUS,
  "zh-cn": zhCN,
  "zh-tw": zhTW,
  "ja-jp": ja,
  "es-es": es,
  "ko-kr": ko,
  "fr-fr": fr,
  "de-de": de,
};

export const createTimeAgo = (
  date: MaybeAccessor<DateInit>,
): string => {
  return createTimeAgoPrimitive(date, {
    min: 30000, // 30 seconds
    max: 1000 * 60 * 60 * 24, // 1 day
    relativeFormatter: (now, target) => {
      if (
        now.getTime() - target.getTime() <
        1000 * 60 * 60 // 1 hour
      ) {
        return formatDistance(target, now, {
          locale: locale[resolvedLocale()],
          addSuffix: true,
        });
      } else {
        return formatRelative(target, now, {
          locale: locale[resolvedLocale()],
        });
      }
    },
    dateFormatter: (date) => {
      return new Date(date).toLocaleString(
        resolvedLocale(),
      );
    },
    messages: {
      justNow: t("common.timeago.just_now"),
    },
  })[0]();
};
