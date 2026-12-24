import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.regex.Pattern;
class SigmaRegexReference {
    public static void main(String[] args) {
        String[][] cases={
            {"aBc ABC", "(?i)abc", "X", "all"},
            {"before\nBEGIN\ninside\nEND\nafter", "(?s)BEGIN.*?END", "", "all"},
            {"first\nmarker line\nlast", "(?m)^marker.*$", "", "all"},
            {"item12 item34", "item(\\d+)", "N$1", "all"},
            {"item12", "item(\\d+)", "[$0]/$1", "all"},
            {"item12", "item(?<num>\\d+)", "N${num}", "all"},
            {"item12", "item(\\d+)", "$12", "all"},
            {"item12", "item(\\d+)", "\\$1", "all"},
            {"item12", "item(\\d+)", "\\\\$1", "all"},
            {"ab a", "a(b)?", "[$1]", "all"},
            {"prefix item12 item34", "item(\\d+)", "N$1", "first"},
            {"no matching value", "item(\\d+)", "N$1", "first"},
        };
        Base64.Encoder encoder=Base64.getEncoder();
        for (String[] row:cases) {
            var re=Pattern.compile(row[1]);
            var m=re.matcher(row[0]);
            String result=row[3].equals("first") ? (m.find()?re.matcher(m.group()).replaceFirst(row[2]):"") : m.replaceAll(row[2]);
            String[] values={row[0], row[1], row[2], row[3],result};
            for(int i=0;i<values.length;i++) {
                if(i>0)System.out.print("\t");
                System.out.print(encoder.encodeToString(values[i].getBytes(StandardCharsets.UTF_8)));
            }
            System.out.println();
        }
    }
}
