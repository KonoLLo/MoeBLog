import com.github.liuyueyi.quick.transfer.ChineseUtils;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
class SigmaT2sReference {
    public static void main(String[] args) {
        String[] cases = {"繁體中文閱讀", "第十二章 風起雲湧", "皇后與後宮", "乾隆與乾燥", "一隻貓", "著作與看著", "頭髮發展", "軟體與網路", "ABC 123 😀", "簡體已經轉換", "棋聖與碁聖", "教廷", "\n測試\t文字\n", ""};
        for (String input : cases) {
            String result = ChineseUtils.t2s(input);
            Base64.Encoder encoder = Base64.getEncoder();
            System.out.println(encoder.encodeToString(input.getBytes(StandardCharsets.UTF_8)) + "\t" + encoder.encodeToString(result.getBytes(StandardCharsets.UTF_8)));
        }
    }
}
